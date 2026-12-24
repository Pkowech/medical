import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Quiz } from '@prisma/client';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { RedisService } from '#infrastructure/redis/redis.service';
import { QuizUtils } from '#common/utils/quiz.utils';
import {
  CreateQuizDto,
  UpdateQuizDto,
} from '#common/dto/assessment.dto';
import { ImportQuizDto } from '#common/dto/question-bank.dto';
import { QuestionBankService } from './question-bank.service';
import { AssessmentCacheService } from './assessment-cache.service';
import { GlobalSearchSyncService } from '../../../../infrastructure/search/services/global-search-sync.service';
import { assertLearnerSupportedQuestionTypes } from './quiz-validation.utils';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import {
  assertCourseManager,
} from '../../../../common/utils/course-authorization.utils';
import { MAX_QUESTION_EXPOSURES } from './question-quality.constants';

@Injectable()
export class QuizManagementService {
  private readonly logger = new Logger(QuizManagementService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly assessmentCacheService: AssessmentCacheService,
    private readonly questionBankService: QuestionBankService,
    private readonly searchSync: GlobalSearchSyncService,
  ) {}

  async importQuiz(data: ImportQuizDto, creatorId: string): Promise<Quiz> {
    let { courseId, unitId } = data;
    const { topicId } = data;
    if (unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { id: true, courseId: true },
      });
      if (!unit) throw new NotFoundException(`Unit ${unitId} not found`);
      if (courseId && courseId !== unit.courseId) {
        throw new BadRequestException(
          'The selected unit does not belong to the course',
        );
      }
      courseId = unit.courseId;
    }

    if (topicId) {
      const topic = await this.prisma.topic.findUnique({
        where: { id: topicId },
        select: {
          id: true,
          unitId: true,
          unit: { select: { courseId: true } },
        },
      });
      if (!topic) throw new NotFoundException(`Topic ${topicId} not found`);
      if (unitId && unitId !== topic.unitId) {
        throw new BadRequestException(
          'The selected topic does not belong to the unit',
        );
      }
      unitId = topic.unitId;
      courseId = topic.unit.courseId;
    }
    if (courseId) {
      await assertCourseManager(this.prisma, courseId, creatorId);
    }

    if (
      (!data.questions || data.questions.length === 0) &&
      (!data.existingQuestionIds || data.existingQuestionIds.length === 0)
    ) {
      throw new BadRequestException(
        'Provide at least one new or existing question',
      );
    }
    if (
      (data.questions?.length ?? 0) + (data.existingQuestionIds?.length ?? 0) >
      100
    ) {
      throw new BadRequestException('A quiz can contain at most 100 questions');
    }
    const preparedQuestions = (data.questions ?? []).map((question) => {
      this.questionBankService.validateQuestionOptions(
        question.type,
        question.options,
      );
      return {
        ...question,
        courseId: question.courseId ?? courseId,
        unitId: question.unitId ?? unitId,
        topicIds: question.topicIds?.length
          ? question.topicIds
          : data.topicId
            ? [data.topicId]
            : [],
      };
    });
    if (data.isPublished) {
      assertLearnerSupportedQuestionTypes(preparedQuestions);
    }
    for (const question of preparedQuestions) {
      await this.questionBankService.validateCourseAndUnit(
        question.courseId,
        question.unitId,
      );
    }
    const preparedQuestionTexts = new Set<string>();
    for (const question of preparedQuestions) {
      const normalizedText = question.questionText
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
      if (preparedQuestionTexts.has(normalizedText)) {
        throw new BadRequestException(
          'The quiz contains duplicate question text',
        );
      }
      preparedQuestionTexts.add(normalizedText);
      await this.questionBankService.ensureNoNearDuplicate(
        question.questionText,
      );
    }

    const topicIds = [...new Set(preparedQuestions.flatMap((q) => q.topicIds))];
    if (topicIds.length > 0) {
      const topics = await this.prisma.topic.findMany({
        where: { id: { in: topicIds } },
        select: {
          id: true,
          unitId: true,
          unit: { select: { courseId: true } },
        },
      });
      if (topics.length !== topicIds.length) {
        throw new BadRequestException(
          'One or more question topic IDs do not exist',
        );
      }
      const topicsById = new Map(topics.map((topic) => [topic.id, topic]));
      for (const question of preparedQuestions) {
        for (const topicId of question.topicIds) {
          const topic = topicsById.get(topicId)!;
          if (question.unitId && topic.unitId !== question.unitId) {
            throw new BadRequestException(
              `Topic ${topicId} does not belong to question unit ${question.unitId}`,
            );
          }
          if (question.courseId && topic.unit.courseId !== question.courseId) {
            throw new BadRequestException(
              `Topic ${topicId} does not belong to question course ${question.courseId}`,
            );
          }
        }
      }
    }

    const quiz = await this.prisma.$transaction(async (tx) => {
      const questionRecords: Array<{
        questionId: string;
        questionVersionId: string;
        order: number;
        points: number;
      }> = [];
      const existingQuestionIds = [...new Set(data.existingQuestionIds ?? [])];
      if (existingQuestionIds.length > 0) {
        const existingQuestions = await tx.question.findMany({
          where: {
            id: { in: existingQuestionIds },
            isActive: true,
            usageCount: { lt: MAX_QUESTION_EXPOSURES },
            questionModerationCase: { is: null },
          },
          select: {
            id: true,
            points: true,
            type: true,
            versions: {
              where: data.isPublished
                ? { status: 'published' }
                : { status: { in: ['published', 'approved', 'draft'] } },
              orderBy: { version: 'desc' },
              take: 1,
              select: { id: true },
            },
          },
        });
        if (existingQuestions.length !== existingQuestionIds.length) {
          throw new BadRequestException(
            'One or more existing question IDs are inactive or do not exist',
          );
        }
        if (data.isPublished) {
          assertLearnerSupportedQuestionTypes(existingQuestions);
        }
        for (const question of existingQuestions) {
          if (!question.versions[0]) {
            throw new BadRequestException(`Question ${question.id} has no immutable version`);
          }
          questionRecords.push({
            questionId: question.id,
            questionVersionId: question.versions[0].id,
            order: questionRecords.length + 1,
            points: question.points,
          });
        }
      }
      for (const question of preparedQuestions) {
        const createdQuestion = await tx.question.create({
          data: {
            text: question.questionText,
            type: question.type,
            difficulty: question.difficulty,
            category: question.category,
            explanation: question.explanation,
            conceptsCovered: question.conceptsCovered ?? [],
            tags: question.tags ?? [],
            topicIds: question.topicIds,
            points: question.points ?? 1,
            courseId: question.courseId,
            unitId: question.unitId,
            difficultyIndex: QuizUtils.getDifficultyIndex(question.difficulty),
            createdBy: creatorId,
            isActive: true,
            sourceType: question.sourceType ?? 'instructor_created',
            sourceLabel: question.sourceLabel,
            sourceMaterialId: question.sourceMaterialId,
            sourcePage: question.sourcePage,
            originalQuestionNumber: question.originalQuestionNumber,
            options: {
              create: question.options.map((option, optionOrder) => ({
                text: option.text,
                isCorrect: option.isCorrect ?? false,
                order: optionOrder,
              })),
            },
          },
          select: { id: true },
        });
        const createdOptions = question.options ?? [];
        await tx.questionVersion.create({
          data: {
            questionId: createdQuestion.id,
            version: 1,
            text: question.questionText,
            type: question.type,
            difficulty: question.difficulty,
            category: question.category,
            explanation: question.explanation,
            optionsSnapshot: JSON.parse(JSON.stringify(createdOptions)) as Prisma.InputJsonValue,
            conceptsCovered: question.conceptsCovered ?? [],
            tags: question.tags ?? [],
            points: question.points ?? 1,
            status: data.isPublished ? 'published' : 'draft',
            createdBy: creatorId,
            publishedAt: data.isPublished ? new Date() : null,
          },
        });
        await tx.questionAuditEvent.create({
          data: {
            questionId: createdQuestion.id,
            actorId: creatorId,
            action: 'imported',
            after: { version: 1, status: data.isPublished ? 'published' : 'draft' },
          },
        });
        questionRecords.push({
          questionId: createdQuestion.id,
          questionVersionId: (await tx.questionVersion.findFirstOrThrow({
            where: { questionId: createdQuestion.id },
            orderBy: { version: 'desc' },
            select: { id: true },
          })).id,
          order: questionRecords.length + 1,
          points: question.points ?? 1,
        });
      }

      const createdQuiz = await tx.quiz.create({
        data: {
          title: data.title,
          description: data.description,
          unitId,
          topicId,
          passingScore: data.passingScore ?? 70,
          isPublished: data.isPublished ?? false,
          publishedAt: data.isPublished ? new Date() : null,
          createdBy: creatorId,
          questionCount: questionRecords.length,
          questions: { create: questionRecords },
        },
      });
      return createdQuiz;
    });

    await this.assessmentCacheService.invalidateAssessmentCaches(
      [
        ...new Set(
          preparedQuestions
            .map((question) => question.unitId)
            .filter((id): id is string => Boolean(id)),
        ),
        ...(unitId ? [unitId] : []),
      ],
      [
        ...new Set(preparedQuestions.flatMap((question) => question.topicIds)),
        ...(topicId ? [topicId] : []),
      ],
    );
    await this.searchSync.syncEntity('quiz', quiz.id);
    return quiz;
  }

  async publishQuiz(quizId: string, creatorId: string): Promise<Quiz> {
    const { quiz, publishedQuiz } = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM quizzes WHERE id = ${quizId} FOR UPDATE
      `;
        const currentQuiz = await tx.quiz.findUnique({
          where: { id: quizId },
          select: {
            id: true,
            createdBy: true,
            unitId: true,
            topicId: true,
            publishedAt: true,
          },
        });
        if (!currentQuiz)
          throw new NotFoundException(`Quiz ${quizId} not found`);
        await this.assertQuizManager(
          currentQuiz.createdBy,
          currentQuiz.unitId,
          currentQuiz.topicId,
          creatorId,
        );
        const questionCount = await tx.quizQuestion.count({
          where: { quizId },
        });
        if (questionCount < 1) {
          throw new BadRequestException(
            'A quiz must contain at least one question before publishing',
          );
        }
        const questions = await tx.quizQuestion.findMany({
          where: { quizId },
          select: {
            questionVersionId: true,
            questionVersion: { select: { id: true, type: true, status: true } },
          },
        });
        if (
          questions.some(
            ({ questionVersionId, questionVersion }) =>
              !questionVersionId ||
              !questionVersion ||
              questionVersion.id !== questionVersionId ||
              questionVersion.status !== 'published',
          )
        ) {
          throw new BadRequestException(
            'Every quiz question must reference a published immutable question version',
          );
        }
        assertLearnerSupportedQuestionTypes(
          questions.map(({ questionVersion }) => questionVersion!),
        );
        const published = await tx.quiz.update({
          where: { id: quizId },
          data: {
            isPublished: true,
            publishedAt: currentQuiz.publishedAt ?? new Date(),
            questionCount,
          },
        });
        return { quiz: currentQuiz, publishedQuiz: published };
      },
    );
    await this.assessmentCacheService.invalidateAssessmentCaches(
      quiz.unitId ? [quiz.unitId] : [],
      quiz.topicId ? [quiz.topicId] : [],
      [quiz.id],
    );
    await this.searchSync.syncEntity('quiz', quizId);
    return publishedQuiz;
  }

  @ApiOperation({ summary: 'Create a new quiz' })
  @ApiResponse({ status: 201, description: 'Quiz created successfully' })
  async create(data: CreateQuizDto, creatorId: string): Promise<Quiz> {
    if (data.isPublished && !data.questions?.length) {
      throw new BadRequestException(
        'A quiz must contain at least one question before publishing',
      );
    }
    await this.assertCourseManagerForScope(
      data.unitId,
      data.topicId,
      creatorId,
    );
    const cacheKey = `quiz:create:${JSON.stringify(data)}:${creatorId}`;
    const cachedQuiz = await this.redisService.get(cacheKey);
    if (cachedQuiz) {
      try {
        return JSON.parse(cachedQuiz);
      } catch {
        this.logger.warn(`Corrupt cache for quiz creation: ${cacheKey}`);
        await this.redisService.del(cacheKey);
      }
    }

    const quiz = await this.prisma.$transaction(async (tx) => {
      const createdQuiz = await tx.quiz.create({
        data: {
          title: data.title || 'Untitled Quiz',
          description: data.description,
          instructions: data.instructions,
          timeLimit: data.timeLimit,
          unitId: data.unitId,
          topicId: data.topicId,
          maxAttempts: data.maxAttempts ?? 3,
          passingScore: data.passingScore ?? 70,
          shuffleQuestions: data.shuffleQuestions ?? false,
          showResults: data.showResults ?? true,
          availableFrom: data.availableFrom
            ? new Date(data.availableFrom)
            : undefined,
          availableUntil: data.availableUntil
            ? new Date(data.availableUntil)
            : undefined,
          expiresAt: data.expiresAt ? new Date(data.expiresAt) : undefined,
          isPublished: data.isPublished || false,
          createdBy: creatorId,
        },
      });

      if (data.questions && data.questions.length > 0) {
        const questions = await tx.question.findMany({
          where: {
            id: { in: data.questions },
            isActive: true,
            usageCount: { lt: MAX_QUESTION_EXPOSURES },
            questionModerationCase: { is: null },
          },
          select: {
            id: true,
            points: true,
            versions: {
              where: data.isPublished
                ? { status: 'published' }
                : { status: { in: ['published', 'approved', 'draft'] } },
              orderBy: { version: 'desc' },
              take: 1,
              select: { id: true, type: true, status: true },
            },
          },
        });
        if (questions.length !== data.questions.length) {
          throw new BadRequestException(
            'One or more quiz questions could not be found',
          );
        }
        if (data.isPublished) {
          if (
            questions.some(
              ({ versions }) => versions[0]?.status !== 'published',
            )
          ) {
            throw new BadRequestException(
              'Every published quiz question must have a published immutable version',
            );
          }
          assertLearnerSupportedQuestionTypes(
            questions.map(({ versions }) => versions[0]!),
          );
        }
        if (questions.some(({ versions }) => !versions[0])) {
          throw new BadRequestException(
            'Every quiz question must have an immutable version',
          );
        }
        const questionsById = new Map(questions.map((question) => [question.id, question]));
        await tx.quizQuestion.createMany({
          data: data.questions.map((qId, index) => ({
            quizId: createdQuiz.id,
            questionId: qId,
            questionVersionId: questionsById.get(qId)!.versions[0]!.id,
            order: index + 1,
            points: questionsById.get(qId)!.points,
          })),
        });
      }

      return tx.quiz.findUnique({
        where: { id: createdQuiz.id },
        include: {
          questions: { include: { question: true } },
          unit: true,
        },
      });
    });

    if (!quiz) {
      throw new BadRequestException('Failed to create quiz');
    }

    await this.assessmentCacheService.invalidateAssessmentCaches(
      quiz.unitId ? [quiz.unitId] : [],
      quiz.topicId ? [quiz.topicId] : [],
      [quiz.id],
    );
    await this.redisService.set(cacheKey, JSON.stringify(quiz), 24 * 60 * 60); // 1 day TTL
    this.logger.log(`Created quiz ${quiz.id} by user ${creatorId}`);

    // Sync to global search index
    await this.searchSync.syncEntity('quiz', quiz.id);

    return quiz;
  }

  @ApiOperation({ summary: 'Find quizzes with pagination and filters' })
  @ApiResponse({ status: 200, description: 'List of quizzes with pagination' })
  async findMany(
    pagination: { page?: number; limit?: number },
    filters?: {
      unitId?: string;
      topicId?: string;
      isPublished?: boolean;
      search?: string;
    },
  ) {
    const { page = 1, limit = 10 } = pagination;
    const normalizedPagination = { page, limit };
    const cacheKey = `quizzes:v2:${JSON.stringify({
      pagination: normalizedPagination,
      filters,
    })}`;
    const cachedResult = await this.redisService.get(cacheKey);
    if (cachedResult) {
      try {
        this.logger.log(
          `Retrieved cached quizzes for filters: ${JSON.stringify(filters)}`,
        );
        return JSON.parse(cachedResult);
      } catch {
        this.logger.warn(`Corrupt cache for quizzes list: ${cacheKey}`);
        await this.redisService.del(cacheKey);
      }
    }

    const skip = (page - 1) * limit;

    const whereConditions: Prisma.QuizWhereInput[] = [
      {
        OR: [
          { unitId: null },
          {
            unit: {
              is: {
                isPublished: true,
                course: { is: { status: 'published' } },
              },
            },
          },
        ],
      },
      {
        OR: [
          { topicId: null },
          {
            topic: {
              is: {
                unit: {
                  is: {
                    isPublished: true,
                    course: { is: { status: 'published' } },
                  },
                },
              },
            },
          },
        ],
      },
    ];
    const searchTerms = filters?.search?.trim().split(/\s+/).filter(Boolean);
    if (searchTerms?.length) {
      whereConditions.push(
        ...searchTerms.map((term) => {
          const containsTerm = { contains: term, mode: 'insensitive' as const };
          return {
            OR: [
              { title: containsTerm },
              { description: containsTerm },
              { category: { is: { name: containsTerm } } },
              {
                unit: {
                  is: {
                    OR: [
                      { name: containsTerm },
                      { title: containsTerm },
                      { description: containsTerm },
                    ],
                  },
                },
              },
              {
                unit: {
                  is: {
                    course: {
                      is: {
                        OR: [
                          { name: containsTerm },
                          { title: containsTerm },
                          { code: containsTerm },
                          { description: containsTerm },
                          {
                            category: {
                              is: { name: containsTerm },
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              },
              {
                topic: {
                  is: {
                    OR: [{ name: containsTerm }, { description: containsTerm }],
                  },
                },
              },
            ],
          };
        }),
      );
    }
    const where: Prisma.QuizWhereInput = {
      AND: whereConditions,
      topicPracticeForId: null,
      OR: [
        { examPaper: null },
        { examPaper: { is: { status: 'published' } } },
      ],
      ...(filters?.unitId ? { unitId: filters.unitId } : {}),
      ...(filters?.topicId ? { topicId: filters.topicId } : {}),
      ...(filters?.isPublished !== undefined
        ? { isPublished: filters.isPublished }
        : {}),
    };

    const [quizzes, total] = await Promise.all([
      this.prisma.quiz.findMany({
        where,
        skip,
        take: limit,
        select: {
          id: true,
          title: true,
          description: true,
          timeLimit: true,
          questionCount: true,
          isAdaptive: true,
          maxAttempts: true,
          passingScore: true,
          isPublished: true,
          createdAt: true,
          category: { select: { name: true } },
          unit: {
            select: {
              id: true,
              name: true,
              course: { select: { id: true, name: true } },
            },
          },
          examPaper: { select: { id: true, title: true, examYear: true } },
          _count: {
            select: { attempts: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.quiz.count({ where }),
    ]);

    const result = {
      data: quizzes,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };

    await this.redisService.set(cacheKey, JSON.stringify(result), 1 * 60 * 60); // 1 hour TTL
    this.logger.log(
      `Fetched ${quizzes.length} quizzes with filters: ${JSON.stringify(filters)}`,
    );
    return result;
  }

  @ApiOperation({ summary: 'Find a quiz by ID' })
  @ApiResponse({ status: 200, description: 'Quiz details' })
  async findById(id: string, creatorId?: string): Promise<Quiz> {
    const cacheKey = `quiz:${id}`;
    const cachedQuiz = await this.redisService.get(cacheKey);
    if (cachedQuiz) {
      let cached: Quiz | null = null;
      try {
        cached = JSON.parse(cachedQuiz) as Quiz;
      } catch {
        this.logger.warn(`Corrupt cache for quiz ${id}`);
        await this.redisService.del(cacheKey);
      }
      if (cached) {
        this.logger.log(`Retrieved cached quiz ${id}`);
        if (creatorId && cached.createdBy !== creatorId) {
          throw new ForbiddenException(
            'Only the quiz creator can access this draft',
          );
        }
        return cached;
      }
    }

    const quiz = await this.prisma.quiz.findUnique({
      where: { id },
      include: {
        questions: {
          where: { question: { isActive: true } },
          include: { question: true },
          orderBy: { order: 'asc' },
        },
        unit: {
          include: {
            course: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!quiz) {
      this.logger.error(`Quiz ${id} not found`);
      throw new NotFoundException(`Quiz with ID ${id} not found`);
    }
    if (creatorId && quiz.createdBy !== creatorId) {
      throw new ForbiddenException(
        'Only the quiz creator can access this draft',
      );
    }

    await this.redisService.set(cacheKey, JSON.stringify(quiz), 1 * 60 * 60); // 1 hour TTL
    this.logger.log(`Fetched quiz ${id}`);
    return quiz;
  }

  @ApiOperation({ summary: 'Update a quiz' })
  @ApiResponse({ status: 200, description: 'Quiz updated successfully' })
  async update(
    id: string,
    data: UpdateQuizDto,
    creatorId: string,
  ): Promise<Quiz> {
    const existingQuiz = await this.prisma.quiz.findUnique({ where: { id } });
    if (!existingQuiz) {
      this.logger.error(`Quiz ${id} not found`);
      throw new NotFoundException(`Quiz with ID ${id} not found`);
    }

    await this.assertQuizManager(
      existingQuiz.createdBy,
      existingQuiz.unitId,
      existingQuiz.topicId,
      creatorId,
    );
    if (existingQuiz.isPublished && data.questions?.length === 0) {
      throw new BadRequestException(
        'A published quiz must contain at least one question',
      );
    }

    const quiz = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM quizzes WHERE id = ${id} FOR UPDATE
      `;
      const attempts = await tx.quizAttempt.count({
        where: { quizId: id },
      });
      if (attempts > 0) {
        throw new ConflictException(
          'A quiz with recorded attempts is immutable; create a new quiz version instead',
        );
      }

      const examPaper = await tx.examPaper.findUnique({
        where: { quizId: id },
        select: { status: true },
      });
      if (
        examPaper &&
        !['draft', 'imported', 'structured', 'topic_mapped'].includes(
          examPaper.status,
        )
      ) {
        throw new ConflictException(
          'An examination paper under review, approved, published, or withdrawn cannot be changed',
        );
      }

      if (data.questions) {
        const questions = await tx.question.findMany({
          where: {
            id: { in: data.questions },
            isActive: true,
            usageCount: { lt: MAX_QUESTION_EXPOSURES },
            questionModerationCase: { is: null },
          },
          select: {
            id: true,
            points: true,
            versions: {
              where: existingQuiz.isPublished
                ? { status: 'published' }
                : { status: { in: ['published', 'approved', 'draft'] } },
              orderBy: { version: 'desc' },
              take: 1,
              select: { id: true, type: true, status: true },
            },
          },
        });
        if (questions.length !== data.questions.length) {
          throw new BadRequestException(
            'One or more quiz questions could not be found',
          );
        }
        if (existingQuiz.isPublished) {
          if (
            questions.some(
              ({ versions }) => versions[0]?.status !== 'published',
            )
          ) {
            throw new BadRequestException(
              'Every published quiz question must have a published immutable version',
            );
          }
          assertLearnerSupportedQuestionTypes(
            questions.map(({ versions }) => versions[0]!),
          );
        }
        if (questions.some(({ versions }) => !versions[0])) {
          throw new BadRequestException(
            'Every quiz question must have an immutable version',
          );
        }
        const questionsById = new Map(questions.map((question) => [question.id, question]));
        await tx.quizQuestion.deleteMany({ where: { quizId: id } });
        await tx.quizQuestion.createMany({
          data: data.questions.map((qId, index) => ({
            quizId: id,
            questionId: qId,
            questionVersionId: questionsById.get(qId)!.versions[0]!.id,
            order: index + 1,
            points: questionsById.get(qId)!.points,
          })),
        });
      }

      return tx.quiz.update({
        where: { id },
        data: {
          title: data.title,
          description: data.description,
          instructions: data.instructions,
          timeLimit: data.timeLimit,
          maxAttempts: data.maxAttempts,
          passingScore: data.passingScore,
          shuffleQuestions: data.shuffleQuestions,
          showResults: data.showResults,
          availableFrom: data.availableFrom
            ? new Date(data.availableFrom)
            : undefined,
          availableUntil: data.availableUntil
            ? new Date(data.availableUntil)
            : undefined,
          expiresAt: data.expiresAt ? new Date(data.expiresAt) : undefined,
          questionCount: data.questions?.length,
        },
        include: {
          questions: { include: { question: true } },
          unit: true,
        },
      });
    });

    await this.assessmentCacheService.invalidateAssessmentCaches(
      [existingQuiz.unitId, quiz.unitId].filter((unitId): unitId is string =>
        Boolean(unitId),
      ),
      [existingQuiz.topicId, quiz.topicId].filter(
        (topicId): topicId is string => Boolean(topicId),
      ),
      [id],
    );
    this.logger.log(`Updated quiz ${id} by user ${creatorId}`);

    // Sync to global search index
    await this.searchSync.syncEntity('quiz', quiz.id);

    return quiz;
  }

  @ApiOperation({ summary: 'Delete a quiz' })
  @ApiResponse({ status: 200, description: 'Quiz deleted successfully' })
  async delete(id: string, creatorId: string): Promise<void> {
    const existingQuiz = await this.prisma.quiz.findUnique({ where: { id } });
    if (!existingQuiz) {
      this.logger.error(`Quiz ${id} not found`);
      throw new NotFoundException(`Quiz with ID ${id} not found`);
    }

    await this.assertQuizManager(
      existingQuiz.createdBy,
      existingQuiz.unitId,
      existingQuiz.topicId,
      creatorId,
    );

    await this.prisma.$transaction(async (tx) => {
      const attemptCount = await tx.quizAttempt.count({
        where: { quizId: id },
      });
      if (attemptCount > 0) {
        throw new ConflictException(
          'A quiz with recorded attempts cannot be deleted',
        );
      }

      await tx.quizQuestion.deleteMany({ where: { quizId: id } });
      await tx.quiz.delete({ where: { id } });
    });

    await this.assessmentCacheService.invalidateAssessmentCaches(
      existingQuiz.unitId ? [existingQuiz.unitId] : [],
      existingQuiz.topicId ? [existingQuiz.topicId] : [],
      [id],
    );
    await this.searchSync.syncEntity('quiz', id);
    this.logger.log(`Deleted quiz ${id} by user ${creatorId}`);
  }

  private async assertCourseManagerForScope(
    unitId: string | null | undefined,
    topicId: string | null | undefined,
    actorId: string,
  ): Promise<void> {
    let courseId: string | undefined;
    if (topicId) {
      const topic = await this.prisma.topic.findUnique({
        where: { id: topicId },
        select: { unit: { select: { courseId: true } } },
      });
      if (!topic) throw new NotFoundException('Topic not found');
      courseId = topic.unit.courseId;
    } else if (unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { courseId: true },
      });
      if (!unit) throw new NotFoundException('Unit not found');
      courseId = unit.courseId;
    }
    if (courseId) await assertCourseManager(this.prisma, courseId, actorId);
  }

  private async assertQuizManager(
    createdBy: string | null,
    unitId: string | null,
    topicId: string | null,
    actorId: string,
  ): Promise<void> {
    await this.assertCourseManagerForScope(unitId, topicId, actorId);
    const actor = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: {
        userRoles: { select: { role: { select: { name: true } } } },
      },
    });
    if (!actor) throw new NotFoundException('User not found');
    if (
      !actor.userRoles.some(({ role }) => role.name === 'admin') &&
      createdBy !== actorId &&
      !unitId &&
      !topicId
    ) {
      throw new ForbiddenException(
        'Only the quiz creator or an administrator can manage this quiz',
      );
    }
  }
}
