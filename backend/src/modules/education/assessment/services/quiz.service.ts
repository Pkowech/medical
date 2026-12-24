import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { RedisService } from '#infrastructure/redis/redis.service';
import { AssessmentCacheService } from './assessment-cache.service';
import { LEARNER_SUPPORTED_QUESTION_TYPES } from './quiz-validation.utils';
import { Option, Question, QuestionVersion } from '@prisma/client';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { QuestionBankFilters } from '#common/dto/question-bank.dto';
import { QuestionBankService } from './question-bank.service';
import { parseQuestionVersionOptions } from './quiz-attempt.helpers';
import { MAX_QUESTION_EXPOSURES } from './question-quality.constants';

type PublicQuizQuestion = Omit<
  Question,
  'options' | 'explanation' | 'choices' | 'metadata'
> & {
  options: Array<Pick<Option, 'id' | 'text' | 'order'>>;
};

@Injectable()
@ApiTags('quizzes')
export class QuizService {
  private readonly logger = new Logger(QuizService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly assessmentCacheService: AssessmentCacheService,
    private readonly questionBankService: QuestionBankService,
  ) {}

  async assertPublishedUnit(unitId: string): Promise<void> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: unitId },
      select: {
        isPublished: true,
        course: { select: { status: true } },
      },
    });

    if (!unit || !unit.isPublished || unit.course.status !== 'published') {
      throw new NotFoundException(`Published unit ${unitId} not found`);
    }
  }

  private getUnitQuestionsCacheKey(
    unitId: string,
    quizzes: Array<{
      id: string;
      isPublished: boolean;
      updatedAt: Date;
      availableFrom?: Date | null;
      availableUntil?: Date | null;
      expiresAt?: Date | null;
    }>,
  ): string {
    const version = quizzes
      .map(
        ({
          id,
          isPublished,
          updatedAt,
          availableFrom,
          availableUntil,
          expiresAt,
        }) =>
          `${id}:${isPublished ? 'published' : 'draft'}:${updatedAt.getTime()}:${availableFrom?.getTime() ?? 'null'}:${availableUntil?.getTime() ?? 'null'}:${expiresAt?.getTime() ?? 'null'}`,
      )
      .sort()
      .join('|');
    return `unit:${unitId}:questions:v5:${version || 'none'}`;
  }

  isQuizParentPublished(quiz: {
    unitId: string | null;
    topicId: string | null;
    unit?: {
      isPublished: boolean;
      course: { status: string };
    } | null;
    topic?: {
      unit: { isPublished: boolean; course: { status: string } };
    } | null;
  }): boolean {
    if (
      quiz.unitId &&
      (!quiz.unit ||
        !quiz.unit.isPublished ||
        quiz.unit.course.status !== 'published')
    ) {
      return false;
    }
    if (
      quiz.topicId &&
      (!quiz.topic ||
        !quiz.topic.unit.isPublished ||
        quiz.topic.unit.course.status !== 'published')
    ) {
      return false;
    }
    return true;
  }

  isQuizAvailable(
    quiz: {
      availableFrom?: Date | null;
      availableUntil?: Date | null;
      expiresAt?: Date | null;
    },
    now = new Date(),
  ): boolean {
    return (
      (!quiz.availableFrom || quiz.availableFrom <= now) &&
      (!quiz.availableUntil || quiz.availableUntil > now) &&
      (!quiz.expiresAt || quiz.expiresAt > now)
    );
  }

  getPublicQuestionWhere(): Prisma.QuestionWhereInput {
    return {
      isActive: true,
      usageCount: { lt: MAX_QUESTION_EXPOSURES },
      questionModerationCase: { is: null },
      type: { in: [...LEARNER_SUPPORTED_QUESTION_TYPES] },
      AND: [
        {
          OR: [
            { unitId: null, courseId: null },
            { unitId: null, course: { is: { status: 'published' } } },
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
            { quizQuestions: { none: {} } },
            {
              quizQuestions: {
                some: { quiz: { is: { topicPracticeForId: { not: null } } } },
              },
            },
            {
              quizQuestions: {
                some: {
                  quiz: {
                    is: {
                      isPublished: true,
                      OR: [
                        { examPaper: null },
                        { examPaper: { is: { status: 'published' } } },
                      ],
                      AND: [
                        {
                          OR: [
                            { unitId: null, topicId: null },
                            {
                              unit: {
                                is: {
                                  isPublished: true,
                                  course: { is: { status: 'published' } },
                                },
                              },
                            },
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
                      ],
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    };
  }

  async getQuestionBank(filters: QuestionBankFilters) {
    return this.questionBankService.findQuestions({
      ...filters,
      page: Math.max(1, Number(filters.page) || 1),
      limit: Math.min(100, Math.max(1, Number(filters.limit) || 20)),
    });
  }

  toPublicQuizQuestion(
    question: Question & {
      options: Array<Pick<Option, 'id' | 'text' | 'order'>>;
    },
  ): PublicQuizQuestion {
    const { options, explanation, choices, metadata, ...publicQuestion } =
      question;
    void explanation;
    void choices;
    void metadata;
    return {
      ...publicQuestion,
      options: options.map(({ id, text, order }) => ({ id, text, order })),
    };
  }

  private toPublicQuestionVersion(
    question: Question & {
      options: Array<Pick<Option, 'id' | 'text' | 'order'>>;
    },
    version: Pick<
      QuestionVersion,
      | 'id'
      | 'text'
      | 'type'
      | 'difficulty'
      | 'category'
      | 'explanation'
      | 'points'
      | 'optionsSnapshot'
    >,
  ): PublicQuizQuestion {
    return this.toPublicQuizQuestion({
      ...question,
      text: version.text,
      type: version.type,
      difficulty: version.difficulty,
      category: version.category,
      explanation: version.explanation,
      points: version.points,
      options: parseQuestionVersionOptions(
        version.id,
        version.optionsSnapshot,
      ).map(({ id, text, order }) => ({ id, text, order })),
    });
  }

  @ApiOperation({ summary: 'Get questions for a unit' })
  @ApiResponse({ status: 200, description: 'Questions retrieved successfully' })
  async getQuestionsByUnit(
    unitId: string,
    userId?: string,
  ): Promise<PublicQuizQuestion[]> {
    await this.assertPublishedUnit(unitId);

    const now = new Date();
    const optionInclude = {
      options: {
        select: { id: true, text: true, order: true },
        orderBy: { order: 'asc' as const },
      },
    };
    if (userId) {
      const activeAttempt = await this.prisma.quizAttempt.findFirst({
        where: {
          userId,
          completedAt: null,
          quiz: {
            is: {
              unitId,
              topicId: null,
              OR: [
                { isPublished: true },
                { autoGeneratedQuizzes: { some: { userId } } },
              ],
            },
          },
        },
        orderBy: { startedAt: 'desc' },
        select: { quizId: true },
      });
      if (activeAttempt) {
        const activeQuiz = await this.prisma.quiz.findFirst({
          where: {
            id: activeAttempt.quizId,
            unit: {
              is: {
                isPublished: true,
                course: { is: { status: 'published' } },
              },
            },
          },
          include: {
            questions: {
              where: { question: this.getPublicQuestionWhere() },
              orderBy: { order: 'asc' },
              include: {
                question: { include: optionInclude },
                questionVersion: true,
              },
            },
          },
        });
        if (activeQuiz) {
          return activeQuiz.questions.map(({ question, questionVersion }) =>
            this.toPublicQuestionVersion(question, questionVersion),
          );
        }
      }
    }

    const quizVersions = await this.prisma.quiz.findMany({
      where: { unitId, topicId: null },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        isPublished: true,
        updatedAt: true,
        availableFrom: true,
        availableUntil: true,
        expiresAt: true,
      },
    });
    const publishedQuiz = quizVersions.find(
      (quiz) => quiz.isPublished && this.isQuizAvailable(quiz, now),
    );

    const cacheKey = this.getUnitQuestionsCacheKey(unitId, quizVersions);
    const cachedQuestions = await this.redisService.get(cacheKey);
    if (cachedQuestions) {
      try {
        this.logger.debug(`Retrieved cached questions for unit ${unitId}`);
        return JSON.parse(cachedQuestions);
      } catch {
        this.logger.warn(`Corrupt cache for unit ${unitId} questions`);
        await this.redisService.del(cacheKey);
      }
    }

    const questions: PublicQuizQuestion[] = publishedQuiz
      ? await this.prisma.quiz
          .findFirst({
            where: {
              unitId,
              topicId: null,
              isPublished: true,
              AND: [
                {
                  OR: [
                    { availableFrom: null },
                    { availableFrom: { lte: now } },
                  ],
                },
                {
                  OR: [
                    { availableUntil: null },
                    { availableUntil: { gt: now } },
                  ],
                },
                { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
              ],
            },
            orderBy: { updatedAt: 'desc' },
            include: {
              questions: {
                where: { question: this.getPublicQuestionWhere() },
                orderBy: { order: 'asc' },
                include: {
                  question: { include: optionInclude },
                  questionVersion: true,
                },
              },
            },
          })
          .then((quiz) => {
            const questionList = quiz
              ? quiz.questions.map(({ question, questionVersion }) =>
                  this.toPublicQuestionVersion(question, questionVersion),
                )
              : [];
            return questionList;
          })
      : await this.prisma.question
          .findMany({
            where: {
              unitId,
              isActive: true,
              versions: { some: { status: 'published' } },
            },
            orderBy: { createdAt: 'desc' },
            include: {
              ...optionInclude,
              versions: {
                where: { status: 'published' },
                orderBy: { version: 'desc' },
                take: 1,
              },
            },
          })
          .then((items) =>
            items.flatMap((question) => {
              const version = question.versions[0];
              return version
                ? [this.toPublicQuestionVersion(question, version)]
                : [];
            }),
          );

    // Return an empty array when no questions exist for the unit instead of throwing
    // This allows callers (and tests) to handle empty quizzes gracefully.
    await this.redisService.set(cacheKey, JSON.stringify(questions), 3600);
    return questions;
  }

  async getQuestionsByAssessmentId(
    assessmentId: string,
    userId: string,
  ): Promise<PublicQuizQuestion[]> {
    const now = new Date();
    const quiz = await this.prisma.quiz.findFirst({
      where: {
        id: assessmentId,
        topicPracticeForId: null,
        OR: [
          { isPublished: true },
          { autoGeneratedQuizzes: { some: { userId } } },
        ],
        AND: [
          { OR: [{ examPaper: null }, { examPaper: { is: { status: 'published' } } }] },
          { OR: [{ availableFrom: null }, { availableFrom: { lte: now } }] },
          { OR: [{ availableUntil: null }, { availableUntil: { gt: now } }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
      },
      include: {
        unit: {
          select: {
            isPublished: true,
            course: { select: { status: true } },
          },
        },
        topic: {
          select: {
            unit: {
              select: {
                isPublished: true,
                course: { select: { status: true } },
              },
            },
          },
        },
        questions: {
          where: { question: this.getPublicQuestionWhere() },
          orderBy: { order: 'asc' },
          include: {
            questionVersion: true,
            question: {
              include: {
                options: {
                  select: { id: true, text: true, order: true },
                  orderBy: { order: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!quiz) {
      throw new NotFoundException(
        `Published assessment ${assessmentId} not found`,
      );
    }

    if (!this.isQuizParentPublished(quiz) || !this.isQuizAvailable(quiz, now)) {
      throw new NotFoundException(
        `Published assessment ${assessmentId} not found`,
      );
    }

    return quiz.questions.map(({ question, questionVersion }) =>
      this.toPublicQuestionVersion(question, questionVersion),
    );
  }
}
