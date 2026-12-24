import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../../../infrastructure/redis/redis.service';
import { AssessmentConfigService } from '../../../../config/assessment.config';
import { QuizUtils } from '../../../../common/utils/quiz.utils';
import {
  AdaptiveQuizConfig,
  QuestionBankFilters,
  PaginatedQuestions,
} from '../../../../common/dto';
import { Prisma, Question, QuestionType } from '@prisma/client';
import {
  QuestionNotFoundException,
  InvalidQuestionTypeException,
} from '../../../../common/exceptions';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import {
  CreateQuestionBankDto,
  UpdateQuestionBankDto,
} from '../../../../common/dto/question-bank.dto';
import { createQuestionVersion } from '../../../../common/utils/question-version.utils';
import { assertCourseManager } from '../../../../common/utils/course-authorization.utils';
import {
  MAX_QUESTION_EXPOSURES,
  MIN_PSYCHOMETRIC_REVIEW_EXPOSURES,
} from './question-quality.constants';

@Injectable()
@ApiTags('questions')
export class QuestionBankService {
  private readonly logger = new Logger(QuestionBankService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly config: AssessmentConfigService,
  ) {}

  private getCacheKey(filters: QuestionBankFilters): string {
    return `questions:${JSON.stringify(filters)}`;
  }

  private async getBlockedQuestionIds(): Promise<string[]> {
    const cases = await this.prisma.questionModerationCase.findMany({
      where: { status: { in: ['open', 'in_review'] } },
      select: { questionId: true },
    });
    return cases.map(item => item.questionId);
  }

  @ApiOperation({ summary: 'Create a new question' })
  // Prisma model types are type-only; use runtime-safe Object for Swagger decorators
  @ApiResponse({
    status: 201,
    description: 'Question created successfully',
    type: Object,
  })
  async createQuestion(
    dto: CreateQuestionBankDto,
    createdBy: string,
  ): Promise<Question> {
    await this.ensureNoNearDuplicate(dto.questionText);
    await this.validateCourseAndUnit(dto.courseId, dto.unitId);
    const questionCourseId =
      dto.courseId ??
      (dto.unitId
        ? (
            await this.prisma.unit.findUnique({
              where: { id: dto.unitId },
              select: { courseId: true },
            })
          )?.courseId
        : undefined);
    if (questionCourseId) {
      await assertCourseManager(this.prisma, questionCourseId, createdBy);
    }
    await this.validateTopics(dto.topicIds ?? [], dto.unitId, dto.courseId);
    this.validateQuestionOptions(dto.type, dto.options);

    const question = await this.prisma.$transaction(async (tx) => {
      const question = await tx.question.create({
        data: {
          text: dto.questionText,
          type: dto.type,
          difficulty: dto.difficulty,
          category: dto.category,
          explanation: dto.explanation,
          conceptsCovered: dto.conceptsCovered ?? [],
          tags: dto.tags ?? [],
          topicIds: dto.topicIds ?? [],
          points: dto.points ?? 1,
          isActive: true,
          courseId: dto.courseId,
          unitId: dto.unitId,
          difficultyIndex: QuizUtils.getDifficultyIndex(dto.difficulty),
          usageCount: 0,
          averageScore: 0,
          createdBy,
          sourceType: dto.sourceType,
          sourceLabel: dto.sourceLabel,
          sourceMaterialId: dto.sourceMaterialId,
          sourcePage: dto.sourcePage,
          originalQuestionNumber: dto.originalQuestionNumber,
        },
      });

      if (dto.options?.length) {
        await tx.option.createMany({
          data: dto.options.map((opt, index) => ({
            questionId: question.id,
            text: opt.text,
            isCorrect: opt.isCorrect ?? false,
            order: index,
          })),
        });
      }

      await tx.questionVersion.create({
        data: {
          questionId: question.id,
          version: 1,
          text: question.text,
          type: question.type,
          difficulty: question.difficulty,
          category: question.category,
          explanation: question.explanation,
          choices:
            question.choices === null
              ? Prisma.DbNull
              : question.choices,
          optionsSnapshot: JSON.parse(JSON.stringify(dto.options ?? [])) as Prisma.InputJsonValue,
          conceptsCovered: question.conceptsCovered,
          tags: question.tags,
          points: question.points,
          status: 'draft',
          createdBy,
        },
      });
      await tx.questionAuditEvent.create({
        data: {
          questionId: question.id,
          actorId: createdBy,
          action: 'created',
          after: { version: 1, status: 'draft' },
        },
      });

      return tx.question.findUnique({
        where: { id: question.id },
        include: { options: true },
      });
    });

    if (!question) {
      // Shouldn't happen since we just created it, but guard for compiler strictness
      throw new Error('Question creation failed');
    }

    await Promise.all([
      this.redisService.delPattern('questions:*'),
      this.redisService.delPattern('adaptive_quiz_questions:*'),
      this.redisService.delPattern('unit:*:questions:v3:*'),
      this.redisService.delPattern('topic:*:questions:v3:*'),
      ...(dto.unitId
        ? [
            this.redisService.del(`unit:${dto.unitId}:questions:v2`),
            this.redisService.del(`unit_quiz:${dto.unitId}`),
          ]
        : []),
      ...(dto.topicIds ?? []).map((topicId) =>
        this.redisService.del(`topic:${topicId}:questions:v2`),
      ),
    ]);
    return question;
  }

  async updateQuestion(
    questionId: string,
    dto: UpdateQuestionBankDto,
    updatedBy: string,
    isAdmin = false,
  ): Promise<Question> {
    await this.assertQuestionManager(questionId, updatedBy, isAdmin);
    if (dto.questionText !== undefined) {
      await this.ensureNoNearDuplicate(dto.questionText, questionId);
    }
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException(
        'At least one question field must be provided',
      );
    }

    const updatedQuestion = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM questions WHERE id = ${questionId} FOR UPDATE
      `;
      const currentQuestion = await tx.question.findUnique({
        where: { id: questionId },
        include: {
          options: { orderBy: { order: 'asc' } },
          quizQuestions: { select: { quizId: true } },
        },
      });
      if (!currentQuestion) {
        throw new QuestionNotFoundException(questionId);
      }

      const quizIds = [
        ...new Set(currentQuestion.quizQuestions.map(({ quizId }) => quizId)),
      ].sort();
      for (const quizId of quizIds) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM quizzes WHERE id = ${quizId} FOR UPDATE
        `;
      }
      if (
        quizIds.length > 0 &&
        (await tx.quizAttempt.count({ where: { quizId: { in: quizIds } } })) > 0
      ) {
        throw new ConflictException(
          'Questions used by attempted quizzes cannot be changed; create a new question instead',
        );
      }

      const questionType = dto.type ?? currentQuestion.type;
      const options = dto.options ?? currentQuestion.options;
      this.validateQuestionOptions(questionType, options);

      if (dto.courseId !== undefined || dto.unitId !== undefined) {
        await this.validateCourseAndUnit(
          dto.courseId ?? currentQuestion.courseId ?? undefined,
          dto.unitId ?? currentQuestion.unitId ?? undefined,
        );
      }

      const metadata =
        currentQuestion.metadata &&
        typeof currentQuestion.metadata === 'object' &&
        !Array.isArray(currentQuestion.metadata)
          ? currentQuestion.metadata
          : {};
      const metadataUpdates = {
        ...(dto.reference !== undefined ? { reference: dto.reference } : {}),
        ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl } : {}),
      };
      const updatedMetadata =
        Object.keys(metadataUpdates).length > 0
          ? { ...metadata, ...metadataUpdates }
          : undefined;

      await tx.question.update({
        where: { id: questionId },
        data: {
          ...(dto.questionText !== undefined ? { text: dto.questionText } : {}),
          ...(dto.type !== undefined ? { type: dto.type } : {}),
          ...(dto.difficulty !== undefined ? { difficulty: dto.difficulty } : {}),
          ...(dto.difficulty !== undefined
            ? {
                difficultyIndex: QuizUtils.getDifficultyIndex(dto.difficulty),
              }
            : {}),
          ...(dto.category !== undefined ? { category: dto.category } : {}),
          ...(dto.points !== undefined ? { points: dto.points } : {}),
          ...(dto.explanation !== undefined
            ? { explanation: dto.explanation }
            : {}),
          ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
          ...(dto.courseId !== undefined ? { courseId: dto.courseId } : {}),
          ...(dto.unitId !== undefined ? { unitId: dto.unitId } : {}),
          ...(updatedMetadata ? { metadata: updatedMetadata } : {}),
        },
      });

      if (dto.options) {
        const existingOptionIds = new Set(
          currentQuestion.options.map(({ id }) => id),
        );
        const requestedOptionIds = dto.options.flatMap((option) =>
          option.id ? [option.id] : [],
        );
        if (
          requestedOptionIds.some((id) => !existingOptionIds.has(id)) ||
          new Set(requestedOptionIds).size !== requestedOptionIds.length
        ) {
          throw new InvalidQuestionTypeException(
            'Question options must belong to this question and cannot be duplicated',
          );
        }

        await tx.option.deleteMany({
          where: {
            questionId,
            id: { notIn: requestedOptionIds },
          },
        });
        for (const [order, option] of dto.options.entries()) {
          if (option.id) {
            await tx.option.update({
              where: { id: option.id },
              data: {
                text: option.text,
                isCorrect: option.isCorrect ?? false,
                order,
              },
            });
          } else {
            await tx.option.create({
              data: {
                questionId,
                text: option.text,
                isCorrect: option.isCorrect ?? false,
                order,
              },
            });
          }
        }
      }

      const question = await tx.question.findUniqueOrThrow({
        where: { id: questionId },
        include: { options: { orderBy: { order: 'asc' } } },
      });
      await createQuestionVersion(
        tx,
        questionId,
        updatedBy,
        'Question bank edit',
      );
      return question;
    });

    await Promise.all([
      this.redisService.delPattern('questions:*'),
      this.redisService.delPattern('adaptive_quiz_questions:*'),
      this.redisService.delPattern('unit:*:questions:v3:*'),
      this.redisService.delPattern('topic:*:questions:v3:*'),
      this.redisService.del(`question:${questionId}:*`),
      ...(updatedQuestion.unitId
        ? [
            this.redisService.del(`unit:${updatedQuestion.unitId}:questions:v2`),
            this.redisService.del(`unit_quiz:${updatedQuestion.unitId}`),
          ]
        : []),
      ...updatedQuestion.topicIds.map((topicId) =>
        this.redisService.del(`topic:${topicId}:questions:v2`),
      ),
    ]);

    return updatedQuestion;
  }

  async approveQuestionVersion(
    questionId: string,
    versionId: string,
    actorId: string,
    isAdmin: boolean,
  ) {
    await this.assertQuestionManager(questionId, actorId, isAdmin);
    return this.transitionQuestionVersion(
      questionId,
      versionId,
      actorId,
      'draft',
      'approved',
      'approved',
    );
  }

  async publishQuestionVersion(
    questionId: string,
    versionId: string,
    actorId: string,
    isAdmin: boolean,
  ) {
    await this.assertQuestionManager(questionId, actorId, isAdmin);
    const version = await this.transitionQuestionVersion(
      questionId,
      versionId,
      actorId,
      'approved',
      'published',
      'published',
    );
    await this.invalidateQuestionCaches(questionId);
    return version;
  }

  async retireQuestionVersion(
    questionId: string,
    versionId: string,
    actorId: string,
    isAdmin: boolean,
  ) {
    await this.assertQuestionManager(questionId, actorId, isAdmin);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM questions WHERE id = ${questionId} FOR UPDATE
      `;
      const version = await tx.questionVersion.findFirst({
        where: { id: versionId, questionId },
      });
      if (!version) throw new QuestionNotFoundException(questionId);
      if (version.status !== 'published') {
        throw new ConflictException('Only a published version can be retired');
      }
      const retired = await tx.questionVersion.updateMany({
        where: { id: version.id, questionId, status: 'published' },
        data: { status: 'retired' },
      });
      if (retired.count !== 1) {
        throw new ConflictException('Question version lifecycle changed');
      }
      const anotherPublishedVersion = await tx.questionVersion.findFirst({
        where: { questionId, status: 'published' },
        select: { id: true },
      });
      if (!anotherPublishedVersion) {
        await tx.question.update({
          where: { id: questionId },
          data: { isActive: false },
        });
      }
      await tx.questionAuditEvent.create({
        data: {
          questionId,
          versionId,
          actorId,
          action: 'version_retired',
          before: { version: version.version, status: version.status },
          after: { version: version.version, status: 'retired' },
        },
      });
      return tx.questionVersion.findUniqueOrThrow({
        where: { id: versionId },
      });
    });
    await this.invalidateQuestionCaches(questionId);
    return result;
  }

  private async transitionQuestionVersion(
    questionId: string,
    versionId: string,
    actorId: string,
    fromStatus: string,
    toStatus: string,
    action: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM questions WHERE id = ${questionId} FOR UPDATE
      `;
      const version = await tx.questionVersion.findFirst({
        where: { id: versionId, questionId },
      });
      if (!version) throw new QuestionNotFoundException(questionId);
      if (version.status !== fromStatus) {
        throw new ConflictException(
          `Only a ${fromStatus} question version can be ${toStatus}`,
        );
      }
      const latest = await tx.questionVersion.findFirst({
        where: { questionId },
        orderBy: { version: 'desc' },
        select: { id: true },
      });
      if (latest?.id !== versionId) {
        throw new ConflictException(
          'Only the latest question version can be approved or published',
        );
      }
      const changed = await tx.questionVersion.updateMany({
        where: { id: versionId, questionId, status: fromStatus },
        data: {
          status: toStatus,
          ...(toStatus === 'published' ? { publishedAt: new Date() } : {}),
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException('Question version lifecycle changed');
      }
      await tx.questionAuditEvent.create({
        data: {
          questionId,
          versionId,
          actorId,
          action: `version_${action}`,
          before: { version: version.version, status: fromStatus },
          after: { version: version.version, status: toStatus },
        },
      });
      if (toStatus === 'published') {
        await tx.question.update({
          where: { id: questionId },
          data: { isActive: true },
        });
      }
      return tx.questionVersion.findUniqueOrThrow({
        where: { id: versionId },
      });
    });
  }

  private async assertQuestionManager(
    questionId: string,
    actorId: string,
    isAdmin: boolean,
  ): Promise<void> {
    const question = await this.prisma.question.findUnique({
      where: { id: questionId },
      select: {
        createdBy: true,
        courseId: true,
        unit: { select: { courseId: true } },
      },
    });
    if (!question) throw new QuestionNotFoundException(questionId);
    if (isAdmin || question.createdBy === actorId) {
      const courseId = question.courseId ?? question.unit?.courseId;
      if (courseId) await assertCourseManager(this.prisma, courseId, actorId);
      return;
    }
    const courseId = question.courseId ?? question.unit?.courseId;
    if (!courseId) {
      throw new ForbiddenException(
        'Only the question creator, an assigned course instructor, or an administrator can manage this question',
      );
    }
    await assertCourseManager(this.prisma, courseId, actorId);
  }

  private async invalidateQuestionCaches(questionId: string): Promise<void> {
    const question = await this.prisma.question.findUnique({
      where: { id: questionId },
      select: { unitId: true, topicIds: true },
    });
    await Promise.all([
      this.redisService.delPattern('questions:*'),
      this.redisService.delPattern('adaptive_quiz_questions:*'),
      this.redisService.delPattern('unit:*:questions:v3:*'),
      this.redisService.delPattern('topic:*:questions:v3:*'),
      this.redisService.del(`question:${questionId}:*`),
      ...(question?.unitId
        ? [
            this.redisService.del(`unit:${question.unitId}:questions:v2`),
            this.redisService.del(`unit_quiz:${question.unitId}`),
          ]
        : []),
      ...(question?.topicIds ?? []).map((topicId) =>
        this.redisService.del(`topic:${topicId}:questions:v2`),
      ),
    ]);
  }

  @ApiOperation({ summary: 'Find questions based on filters' })
  @ApiResponse({
    status: 200,
    description: 'Returns questions matching the filters',
  })
  async findQuestions(
    filters: QuestionBankFilters = {},
  ): Promise<PaginatedQuestions> {
    const cacheKey = this.getCacheKey(filters);
    const cachedResult = await this.redisService.get(cacheKey);
    if (cachedResult) {
      return JSON.parse(cachedResult) as PaginatedQuestions;
    }

    const {
      search,
      type,
      difficulty,
      category,
      courseId,
      unitId,
      tags,
      createdBy,
      isActive = true,
      page = 1,
      limit = 20,
      sortBy = 'createdAt',
      sortOrder = 'DESC',
    } = filters;

    const normalizedSearch = search?.trim();
    const blockedQuestionIds = await this.getBlockedQuestionIds();
    const where: Prisma.QuestionWhereInput = {
      isActive,
      ...(blockedQuestionIds.length ? { id: { notIn: blockedQuestionIds } } : {}),
    };
    if (normalizedSearch) {
      const taggedQuestionIds = await this.prisma.$queryRaw<
        Array<{ id: string }>
      >`
        SELECT q.id
        FROM questions AS q
        WHERE EXISTS (
          SELECT 1
          FROM unnest(q.tags) AS tag_values(tag)
          WHERE POSITION(LOWER(${normalizedSearch}) IN LOWER(tag)) > 0
        )
      `;
      where.OR = [
        { text: { contains: normalizedSearch, mode: 'insensitive' } },
        { id: { in: taggedQuestionIds.map(({ id }) => id) } },
      ];
    }
    if (type) {
      where.type = type;
    }
    if (difficulty) {
      where.difficulty = difficulty;
    }
    if (category) {
      where.category = category;
    }
    if (courseId) {
      where.courseId = courseId;
    }
    if (unitId) {
      where.unitId = unitId;
    }
    if (tags && tags.length > 0) {
      where.tags = { hasSome: tags };
    }
    if (createdBy) {
      where.createdBy = createdBy;
    }
    if (filters.excludeQuestionIds) {
      where.id = { notIn: filters.excludeQuestionIds };
    }

    const [questions, total] = await Promise.all([
      this.prisma.question.findMany({
        where,
        include: { options: true },
        orderBy: { [sortBy]: sortOrder.toLowerCase() },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.question.count({ where }),
    ]);

    const result = {
      questions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    };

    await this.redisService.set(
      cacheKey,
      JSON.stringify(result),
      this.config.questionCacheTTL,
    );
    return result;
  }

  @ApiOperation({ summary: 'Generate questions for an adaptive quiz' })
  @ApiResponse({
    status: 200,
    description: 'List of questions for adaptive quiz',
    type: Object,
  })
  async generateAdaptiveQuiz(
    userId: string,
    config: AdaptiveQuizConfig,
  ): Promise<Question[]> {
    const cacheKey = `adaptive_quiz_questions:${userId}:${JSON.stringify(config)}`;
    const cachedQuestions = await this.redisService.get(cacheKey);
    if (cachedQuestions) {
      return JSON.parse(cachedQuestions);
    }

    const {
      targetDifficulty,
      questionCount,
      categories,
      excludeRecent = true,
      recentDays = 7,
      adaptiveAlgorithm = 'irt',
    } = config;

    const blockedQuestionIds = await this.getBlockedQuestionIds();
    const where: any = {
      isActive: true,
      ...(blockedQuestionIds.length ? { id: { notIn: blockedQuestionIds } } : {}),
    };
    if (targetDifficulty) {
      where.difficulty = targetDifficulty;
    }
    if (categories && categories.length > 0) {
      where.category = { in: categories };
    }
    if (excludeRecent) {
      const recentDate = new Date(
        Date.now() - recentDays * 24 * 60 * 60 * 1000,
      );
      where.NOT = {
        userResponses: {
          some: { userId, createdAt: { gt: recentDate } },
        },
      };
    }

    let orderBy: any = [{ id: 'asc' }];
    if (adaptiveAlgorithm === 'irt') {
      orderBy = [{ difficultyIndex: 'asc' }, { id: 'asc' }];
    } else if (adaptiveAlgorithm === 'weighted') {
      orderBy = [{ difficultyIndex: 'asc' }, { id: 'asc' }];
    }

    const questions = await this.prisma.question.findMany({
      where,
      take: questionCount,
      orderBy,
      include: { options: true },
    });

    await this.redisService.set(
      cacheKey,
      JSON.stringify(questions),
      1 * 60 * 60,
    );
    return questions;
  }

  async updateQuestionStatistics(
    questionId: string,
    isCorrect: boolean,
    _responseTime: number,
  ): Promise<void> {
    const question = await this.prisma.question.findUnique({
      where: { id: questionId },
    });
    if (!question) {
      throw new QuestionNotFoundException(questionId);
    }
    if (question.usageCount >= MAX_QUESTION_EXPOSURES) {
      throw new ConflictException(
        `Question ${questionId} has reached its exposure limit`,
      );
    }

    const currentScore = isCorrect ? 1 : 0;
    const newUsageCount = question.usageCount + 1;
    const avgScore = question.averageScore ?? 0;
    const newAverageScore =
      (avgScore * question.usageCount + currentScore) / newUsageCount;

    // Local DB update for immediate consistency
    await this.prisma.question.update({
      where: { id: questionId },
      data: {
        usageCount: newUsageCount,
        successRate:
          (question.successRate * question.usageCount + currentScore) /
          newUsageCount,
        averageScore: newAverageScore,
        difficultyIndex: 1 - newAverageScore,
      },
    });
    await Promise.all([
      this.redisService.delPattern('questions:*'),
      this.redisService.delPattern('adaptive_quiz_questions:*'),
      this.redisService.delPattern('unit:*:questions:v3:*'),
      this.redisService.delPattern('topic:*:questions:v3:*'),
      ...(question.unitId
        ? [
            this.redisService.del(`unit:${question.unitId}:questions:v2`),
            this.redisService.del(`unit_quiz:${question.unitId}`),
          ]
        : []),
      ...question.topicIds.map((topicId) =>
        this.redisService.del(`topic:${topicId}:questions:v2`),
      ),
    ]);

    await this.redisService.del(`question:${questionId}:*`);

    // Invalidate the unit-level generated quiz cache so the next request
    // gets a fresh quiz that reflects updated question difficulty indices.
    if (question.unitId) {
      await this.redisService.del(`unit_quiz:${question.unitId}`);
      this.logger.debug(
        `Invalidated unit_quiz cache for unit ${question.unitId} after updating question ${questionId}`,
      );
    }

  }

  async getPsychometricReview(actorId: string, isAdmin: boolean) {
    const actor = await this.prisma.user.findUnique({
      where: { id: actorId },
      select: { institutionId: true },
    });
    if (!actor) throw new NotFoundException('User not found');

    const managedCourse: Prisma.CourseWhereInput = {
      AND: [
        {
          OR: [
            { createdById: actorId },
            { instructors: { some: { userId: actorId } } },
          ],
        },
        actor.institutionId
          ? {
              OR: [
                { institutionId: null },
                { institutionId: actor.institutionId },
              ],
            }
          : { institutionId: null },
      ],
    };
    const scope: Prisma.QuestionWhereInput | undefined = isAdmin
      ? undefined
      : {
          OR: [
            { createdBy: actorId },
            { course: { is: managedCourse } },
            { unit: { is: { course: { is: managedCourse } } } },
          ],
        };
    const questions = await this.prisma.question.findMany({
      where: {
        isActive: true,
        usageCount: { gte: MIN_PSYCHOMETRIC_REVIEW_EXPOSURES },
        OR: [
          { discrimination: { lt: 0 } },
          { successRate: { gte: 0.98 } },
          { successRate: { lte: 0.02 } },
        ],
        ...(scope ? { AND: [scope] } : {}),
      },
      orderBy: [{ discrimination: 'asc' }, { usageCount: 'desc' }],
      take: 100,
      select: {
        id: true,
        text: true,
        courseId: true,
        unitId: true,
        usageCount: true,
        successRate: true,
        discrimination: true,
        averageTime: true,
      },
    });
    return questions.map((question) => ({
      ...question,
      signals: [
        ...(question.discrimination < 0 ? ['negative_discrimination'] : []),
        ...(question.successRate >= 0.98 ? ['very_high_success_rate'] : []),
        ...(question.successRate <= 0.02 ? ['very_low_success_rate'] : []),
      ],
    }));
  }

  async ensureNoNearDuplicate(
    text: string,
    excludeQuestionId?: string,
  ): Promise<void> {
    const normalizedText = text.trim().replace(/\s+/g, ' ');
    const duplicates = await this.prisma.$queryRaw<
      Array<{ id: string; similarity: number }>
    >`
      SELECT q.id, similarity(lower(q.text), lower(${normalizedText})) AS similarity
      FROM questions q
      WHERE q.is_active = TRUE
        AND lower(q.text) % lower(${normalizedText})
        AND (${excludeQuestionId ?? ''} = '' OR q.id <> ${excludeQuestionId ?? ''})
        AND similarity(lower(q.text), lower(${normalizedText})) >= 0.92
      ORDER BY similarity DESC
      LIMIT 1
    `;
    if (duplicates[0]) {
      throw new ConflictException(
        `Question is too similar to existing question ${duplicates[0].id}; review it instead of creating a duplicate`,
      );
    }
  }

  async validateCourseAndUnit(courseId?: string, unitId?: string) {
    if (courseId) {
      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
      });
      if (!course) {
        throw new NotFoundException('Course not found');
      }
    }
    if (unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: { id: true, courseId: true },
      });
      if (!unit) {
        throw new NotFoundException('Unit not found');
      }
      if (courseId && courseId !== unit.courseId) {
        throw new InvalidQuestionTypeException(
          'The selected unit does not belong to the selected course',
        );
      }
    }
  }

  private async validateTopics(
    topicIds: string[],
    unitId?: string,
    courseId?: string,
  ): Promise<void> {
    if (!topicIds.length) return;
    const topics = await this.prisma.topic.findMany({
      where: { id: { in: topicIds } },
      select: { id: true, unitId: true, unit: { select: { courseId: true } } },
    });
    if (topics.length !== new Set(topicIds).size) {
      throw new NotFoundException('One or more topics were not found');
    }
    if (topics.some(topic =>
      (unitId && topic.unitId !== unitId) ||
      (courseId && topic.unit.courseId !== courseId),
    )) {
      throw new InvalidQuestionTypeException(
        'Every topic must belong to the selected unit and course',
      );
    }
  }

  validateQuestionOptions(
    type: QuestionType,
    options: Array<{ isCorrect?: boolean }>,
  ): void {
    if (!options || options.length === 0) {
      throw new InvalidQuestionTypeException(
        'Question must have at least one option',
      );
    }

    const correctOptions = options.filter((opt) => opt.isCorrect);
    switch (type) {
      case QuestionType.multiple_choice:
        if (correctOptions.length !== 1) {
          throw new InvalidQuestionTypeException(
            'Multiple choice questions must have exactly one correct answer',
          );
        }
        if (options.length < 2) {
          throw new InvalidQuestionTypeException(
            'Multiple choice questions must have at least two options',
          );
        }
        break;
      case QuestionType.multiple_select:
        if (correctOptions.length < 1) {
          throw new InvalidQuestionTypeException(
            'Multiple select questions must have at least one correct answer',
          );
        }
        break;
      case QuestionType.true_false:
        if (options.length !== 2) {
          throw new InvalidQuestionTypeException(
            'True/False questions must have exactly two options',
          );
        }
        if (correctOptions.length !== 1) {
          throw new InvalidQuestionTypeException(
            'True/False questions must have exactly one correct answer',
          );
        }
        break;
    }
  }
}
