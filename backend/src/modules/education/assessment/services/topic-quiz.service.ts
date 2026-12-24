import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  Option,
  Prisma,
  Question,
  Quiz,
  UserActivityType,
} from '@prisma/client';
import type { GateDecision } from '../../courses/types/mastery.types';
import { DEFAULT_MASTERY_PASSING_THRESHOLD } from '../../courses/types/mastery.types';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { RedisService } from '#infrastructure/redis/redis.service';
import { GlobalSearchSyncService } from '#infrastructure/search/services/global-search-sync.service';
import { AssessmentAnalyticsService } from '#modules/ai-analytics/services/assessment-analytics.service';
import { MasteryGateService } from '../../courses/services/mastery-gate.service';
import { QuizUtils } from '#common/utils/quiz.utils';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';
import {
  AssessmentRecommendationService,
  type QuizPerformanceRecommendations,
} from './assessment-recommendation.service';
import { QuizReviewIngestionService } from './quiz-review-ingestion.service';
import { QuizService } from './quiz.service';
import { AssessmentCacheService } from './assessment-cache.service';
import { MaterialQuestionGenerationService } from './material-question-generation.service';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import { MAX_QUESTION_EXPOSURES } from './question-quality.constants';
import {
  canonicalizeOptionResponses,
  parseAttemptQuestionSnapshot,
  parseQuestionVersionOptions,
  parseStoredQuizAnswers,
  shuffleArray,
  type AttemptQuestionSnapshot,
  type AttemptStartQuestion,
  type QuizAttemptStartResult,
  type StoredQuizAnswer,
} from './quiz-attempt.helpers';

type PublicQuizQuestion = Omit<
  Question,
  'options' | 'explanation' | 'choices' | 'metadata'
> & {
  options: Array<Pick<Option, 'id' | 'text' | 'order'>>;
};

@Injectable()
export class TopicQuizService {
  private readonly logger = new Logger(TopicQuizService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly assessmentCacheService: AssessmentCacheService,
    private readonly searchSync: GlobalSearchSyncService,
    private readonly analyticsService: AssessmentAnalyticsService,
    private readonly masteryGateService: MasteryGateService,
    private readonly quizReviewIngestionService: QuizReviewIngestionService,
    private readonly recommendationService: AssessmentRecommendationService,
    private readonly quizService: QuizService,
    private readonly materialQuestionGenerationService: MaterialQuestionGenerationService,
  ) {}

  private async incrementQuestionExposures(
    transaction: Prisma.TransactionClient,
    responses: Array<{ questionId: string; isCorrect: boolean }>,
  ): Promise<void> {
    const questionIds = responses.map(({ questionId }) => questionId);
    if (new Set(questionIds).size !== questionIds.length) {
      throw new ConflictException('Quiz contains duplicate question exposures');
    }
    for (const response of [...responses].sort((left, right) =>
      left.questionId.localeCompare(right.questionId),
    )) {
      await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM questions WHERE id = ${response.questionId} FOR UPDATE
      `;
      const question = await transaction.question.findUnique({
        where: { id: response.questionId },
        select: { usageCount: true, successRate: true },
      });
      if (!question) throw new NotFoundException('Quiz question not found');
      if (question.usageCount >= MAX_QUESTION_EXPOSURES) {
        throw new ConflictException(
          `Question ${response.questionId} has reached its exposure limit`,
        );
      }
      const successRate =
        (question.successRate * question.usageCount +
          (response.isCorrect ? 1 : 0)) /
        (question.usageCount + 1);
      await transaction.question.update({
        where: { id: response.questionId },
        data: {
          usageCount: { increment: 1 },
          successRate,
          difficultyIndex: 1 - successRate,
        },
      });
    }
  }

  async getVisibleTopic(topicId: string) {
    const topic = await this.prisma.topic.findUnique({
      where: { id: topicId },
      select: {
        id: true,
        name: true,
        unitId: true,
        quizQuestionCount: true,
        unit: {
          select: {
            id: true,
            isPublished: true,
            course: { select: { id: true, status: true } },
          },
        },
      },
    });

    if (
      !topic ||
      !topic.unit.isPublished ||
      topic.unit.course.status !== 'published'
    ) {
      throw new NotFoundException(`Published topic ${topicId} not found`);
    }

    return topic;
  }

  private getTopicQuestionsCacheKey(
    topicId: string,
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
    return `topic:${topicId}:questions:v4:${version || 'none'}`;
  }

  async ensureTopicPracticeQuiz(
    tx: Prisma.TransactionClient,
    topic: { id: string; name: string; unitId: string },
    questions: Array<{ id: string; points: number }>,
  ): Promise<Quiz> {
    const versionsByQuestionId = await this.getPublishedQuestionVersions(
      tx,
      questions.map(({ id }) => id),
    );
    const existingQuiz = await tx.quiz.findUnique({
      where: { topicPracticeForId: topic.id },
      include: { _count: { select: { attempts: true } } },
    });
    if (existingQuiz && existingQuiz._count.attempts > 0) {
      return existingQuiz;
    }

    const quiz = await tx.quiz.upsert({
      where: { topicPracticeForId: topic.id },
      create: {
        title: `${topic.name} Practice Quiz`,
        description: `Practice questions for ${topic.name}`,
        topicId: topic.id,
        topicPracticeForId: topic.id,
        unitId: topic.unitId,
        createdBy: 'system-topic-practice',
        isPublished: true,
        publishedAt: new Date(),
        maxAttempts: null,
        passingScore: 70,
        questionCount: questions.length,
        questions: {
          create: questions.map((question, order) => ({
            questionId: question.id,
            questionVersionId: versionsByQuestionId.get(question.id)!.id,
            order,
            points: question.points,
          })),
        },
      },
      update: {
        title: `${topic.name} Practice Quiz`,
        description: `Practice questions for ${topic.name}`,
        unitId: topic.unitId,
        questionCount: questions.length,
        isPublished: true,
        publishedAt: new Date(),
      },
    });

    const existingQuestions = await tx.quizQuestion.findMany({
      where: { quizId: quiz.id },
      select: { questionId: true, questionVersionId: true },
    });
    const existingIds = existingQuestions.map(
      ({ questionId, questionVersionId }) => `${questionId}:${questionVersionId}`,
    );
    const expectedIds = questions.map(({ id }) => id);
    const expectedVersions = questions.map(
      ({ id }) => `${id}:${versionsByQuestionId.get(id)!.id}`,
    );
    if (
      existingIds.length !== expectedIds.length ||
      existingIds.some((id, index) => id !== expectedVersions[index])
    ) {
      await tx.quizQuestion.deleteMany({ where: { quizId: quiz.id } });
      await tx.quizQuestion.createMany({
        data: questions.map((question, order) => ({
          quizId: quiz.id,
          questionId: question.id,
          questionVersionId: versionsByQuestionId.get(question.id)!.id,
          order,
          points: question.points,
        })),
      });
    }
    return quiz;
  }

  @ApiOperation({ summary: 'Get questions for a topic' })
  @ApiResponse({
    status: 200,
    description: 'Topic questions retrieved successfully',
  })
  async getQuestionsByTopic(
    topicId: string,
    applyTopicQuestionLimit = true,
    attemptId?: string,
  ): Promise<PublicQuizQuestion[]> {
    const topic = await this.getVisibleTopic(topicId);
    if (
      attemptId !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        attemptId,
      )
    ) {
      throw new BadRequestException('A valid quiz attempt ID is required');
    }
    const now = new Date();
    const quizVersions = await this.prisma.quiz.findMany({
      where: {
        topicId,
        OR: [{ unitId: null }, { unitId: topic.unitId }],
      },
      select: {
        id: true,
        isPublished: true,
        updatedAt: true,
        availableFrom: true,
        availableUntil: true,
        expiresAt: true,
      },
    });
    const publishedQuizIds = quizVersions
      .filter(
        (quiz) =>
          quiz.isPublished && this.quizService.isQuizAvailable(quiz, now),
      )
      .map((quiz) => quiz.id);
    const cacheKey = this.getTopicQuestionsCacheKey(topicId, quizVersions);
    const cachedQuestions = await this.redisService.get(cacheKey);
    if (cachedQuestions) {
      try {
        this.logger.debug(`Retrieved cached questions for topic ${topicId}`);
        const questions = JSON.parse(cachedQuestions) as PublicQuizQuestion[];
        return applyTopicQuestionLimit
          ? this.selectTopicQuizQuestions(
              topicId,
              questions,
              topic.quizQuestionCount,
              attemptId,
            )
          : questions;
      } catch {
        this.logger.warn(`Corrupt cache for topic ${topicId} questions`);
        await this.redisService.del(cacheKey);
      }
    }

    const optionInclude = {
      options: {
        select: { id: true, text: true, order: true },
        orderBy: { order: 'asc' as const },
      },
    };
    const [publishedQuizzes, standaloneQuestions] = await Promise.all([
      publishedQuizIds.length
        ? this.prisma.quiz.findMany({
            where: { id: { in: publishedQuizIds }, isPublished: true },
            include: {
              questions: {
                      where: {
                        question: this.quizService.getPublicQuestionWhere(),
                        questionVersion: { is: { status: 'published' } },
                      },
                orderBy: { order: 'asc' },
                      include: {
                        question: { include: optionInclude },
                        questionVersion: {
                          select: {
                            id: true,
                            text: true,
                            type: true,
                            explanation: true,
                            points: true,
                            optionsSnapshot: true,
                          },
                        },
                      },
              },
            },
          })
        : Promise.resolve([]),
      this.prisma.question.findMany({
        where: {
          ...this.quizService.getPublicQuestionWhere(),
          topicIds: { has: topicId },
          versions: { some: { status: 'published' } },
        },
        orderBy: { createdAt: 'desc' },
        include: {
          ...optionInclude,
          versions: {
            where: { status: 'published' },
            orderBy: { version: 'desc' },
            take: 1,
            select: {
              id: true,
              text: true,
              type: true,
              explanation: true,
              points: true,
              optionsSnapshot: true,
            },
          },
        },
      }),
    ]);

    const questionById = new Map<
      string,
      Question & { options: Array<Pick<Option, 'id' | 'text' | 'order'>> }
    >();
    for (const quiz of publishedQuizzes) {
      for (const { question, questionVersion } of quiz.questions) {
        questionById.set(question.id, {
          ...question,
          text: questionVersion.text,
          type: questionVersion.type,
          explanation: questionVersion.explanation,
          points: questionVersion.points,
          options: parseQuestionVersionOptions(
            questionVersion.id,
            questionVersion.optionsSnapshot,
          ).map(({ id, text, order }) => ({ id, text, order })),
        });
      }
    }
    for (const question of standaloneQuestions) {
      const version = question.versions[0];
      if (!version) continue;
      questionById.set(question.id, {
        ...question,
        text: version.text,
        type: version.type,
        explanation: version.explanation,
        points: version.points,
        options: parseQuestionVersionOptions(
          version.id,
          version.optionsSnapshot,
        ).map(({ id, text, order }) => ({ id, text, order })),
      });
    }
    const publicQuestions = Array.from(questionById.values())
      .sort(
        (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
      )
      .map((question) => this.quizService.toPublicQuizQuestion(question));
    await this.redisService.set(
      cacheKey,
      JSON.stringify(publicQuestions),
      3600,
    );
    return applyTopicQuestionLimit
      ? this.selectTopicQuizQuestions(
          topicId,
          publicQuestions,
          topic.quizQuestionCount,
          attemptId,
        )
      : publicQuestions;
  }

  selectTopicQuizQuestions(
    topicId: string,
    questions: PublicQuizQuestion[],
    questionCount: number,
    attemptId?: string,
  ): PublicQuizQuestion[] {
    const targetCount =
      Number.isInteger(questionCount) && questionCount > 0
        ? Math.min(questionCount, questions.length)
        : questions.length;
    if (questions.length <= targetCount) return questions;
    if (attemptId) {
      return questions
        .map((question) => ({
          question,
          rank: createHash('sha256')
            .update(`${topicId}:${attemptId}:${question.id}`)
            .digest('hex'),
        }))
        .sort((left, right) => left.rank.localeCompare(right.rank))
        .slice(0, targetCount)
        .map(({ question }) => question);
    }
    return shuffleArray(questions).slice(0, targetCount);
  }

  /**
   * Builds a learner-specific unit quiz from approved bank questions, weighted
   * toward topics where the learner's completed attempts show lower accuracy.
   */
  async generatePersonalizedUnitQuiz(
    unitId: string,
    userId: string,
  ): Promise<Quiz> {
    await this.quizService.assertPublishedUnit(unitId);

    const unit = await this.prisma.unit.findUnique({
      where: { id: unitId },
      select: { id: true, name: true, title: true },
    });
    if (!unit) {
      throw new NotFoundException(`Unit with ID ${unitId} not found`);
    }

    const topics = await this.prisma.topic.findMany({
      where: { unitId },
      select: { id: true, name: true },
    });
    if (!topics.length) {
      return this.generateUnitQuiz(unitId, userId);
    }

    const topicQuestionBuckets = await Promise.all(
      topics.map(async (topic) => ({
        topicId: topic.id,
        questions: await this.prisma.question.findMany({
          where: {
            ...this.quizService.getPublicQuestionWhere(),
            topicIds: { has: topic.id },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: { id: true, points: true },
        }),
      })),
    );
    const unitQuestions = await this.prisma.question.findMany({
      where: {
        ...this.quizService.getPublicQuestionWhere(),
        unitId,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, points: true },
    });

    const selection =
      await this.analyticsService.selectPersonalizedUnitQuizQuestions(
        userId,
        topicQuestionBuckets.map(({ topicId, questions }) => ({
          topicId,
          questionIds: questions.map(({ id }) => id),
        })),
        unitQuestions.map(({ id }) => id),
      );
    if (!topics.some(({ id }) => id === selection.weakestTopicId)) {
      throw new InternalServerErrorException(
        `Rust analytics returned unknown topic ${selection.weakestTopicId} for unit ${unitId}`,
      );
    }
    const questionById = new Map(
      [
        ...topicQuestionBuckets.flatMap(({ questions }) => questions),
        ...unitQuestions,
      ].map((question) => [question.id, question]),
    );
    const selectedQuestions = selection.questionIds.map((id) => {
      const question = questionById.get(id);
      if (!question) {
        throw new InternalServerErrorException(
          `Rust analytics returned unknown question ${id} for unit ${unitId}`,
        );
      }
      return question;
    });

    if (selectedQuestions.length < 5) {
      const generatedDraftCount =
        await this.materialQuestionGenerationService.ensureDraftQuestionsForUnit(
          unitId,
          userId,
        );
      throw new BadRequestException(
        generatedDraftCount
          ? `Not enough approved questions are available. ${generatedDraftCount} material-based question drafts were created and require instructor review before they can be used.`
          : 'Not enough approved questions are available. Material-based question drafts are awaiting instructor review.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const versionsByQuestionId = await this.getPublishedQuestionVersions(
        tx,
        selectedQuestions.map(({ id }) => id),
      );
      return tx.quiz.create({
        data: {
          title: `Unit Practice: ${unit.title || unit.name}`,
          description:
            'Personalized from your completed quiz attempts and the published question bank.',
          unitId,
          topicId: null,
          maxAttempts: 3,
          passingScore: 70,
          isPublished: false,
          createdBy: 'system-auto-generation',
          questionCount: selectedQuestions.length,
          questions: {
            create: selectedQuestions.map((question, index) => ({
              questionId: question.id,
              questionVersionId: versionsByQuestionId.get(question.id)!.id,
              order: index + 1,
              points: question.points,
            })),
          },
          autoGeneratedQuizzes: {
            create: {
              userId,
              weaknessTopicId: selection.weakestTopicId,
              riskLevel: selection.riskLevel,
            },
          },
        },
      });
    });
  }

  @ApiOperation({ summary: 'Generate a quiz for a unit' })
  async generateUnitQuiz(unitId: string, creatorId: string): Promise<Quiz> {
    await this.quizService.assertPublishedUnit(unitId);

    const cacheKey = `unit_quiz:${unitId}`;
    const cachedQuiz = await this.redisService.get(cacheKey);
    if (cachedQuiz) {
      try {
        this.logger.log(`Retrieved cached unit quiz for unit ${unitId}`);
        return JSON.parse(cachedQuiz);
      } catch {
        this.logger.warn(`Corrupt cache for unit quiz: ${cacheKey}`);
        await this.redisService.del(cacheKey);
      }
    }

    const unit = await this.prisma.unit.findUnique({
      where: { id: unitId },
      include: { course: true },
    });
    if (!unit) {
      throw new NotFoundException(`Unit with ID ${unitId} not found`);
    }

    const topics = await this.prisma.topic.findMany({
      where: { unitId },
      select: { id: true },
    });
    const topicQuestionBuckets = await Promise.all(
      topics.map((topic) =>
        this.prisma.question.findMany({
          where: {
            ...this.quizService.getPublicQuestionWhere(),
            topicIds: { has: topic.id },
          },
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: { id: true, points: true },
        }),
      ),
    );
    const unitQuestionBucket = await this.prisma.question.findMany({
      where: {
        ...this.quizService.getPublicQuestionWhere(),
        unitId,
      },
      orderBy: { createdAt: 'desc' },
      take: 10,
      select: { id: true, points: true },
    });
    const questionBuckets = [...topicQuestionBuckets, unitQuestionBucket];
    const selectedQuestions: Array<{ id: string; points: number }> = [];
    const selectedQuestionIds = new Set<string>();
    for (
      let questionIndex = 0;
      selectedQuestions.length < 10;
      questionIndex += 1
    ) {
      let foundQuestion = false;
      for (const bucket of questionBuckets) {
        const question = bucket[questionIndex];
        if (question && !selectedQuestionIds.has(question.id)) {
          selectedQuestionIds.add(question.id);
          selectedQuestions.push(question);
          foundQuestion = true;
          if (selectedQuestions.length === 10) break;
        }
      }
      if (!foundQuestion) break;
    }

    if (selectedQuestions.length < 5) {
      throw new BadRequestException(
        `Not enough questions available across this unit's topics (found ${selectedQuestions.length}, need at least 5)`,
      );
    }

    const quiz = await this.prisma.$transaction(async (tx) => {
      const versionsByQuestionId = await this.getPublishedQuestionVersions(
        tx,
        selectedQuestions.map(({ id }) => id),
      );
      const createdQuiz = await tx.quiz.create({
        data: {
          title: `Unit Quiz for ${unit.title}`,
          description: `Automatically generated quiz for ${unit.title}`,
          unitId,
          maxAttempts: 3,
          passingScore: 70,
          isPublished: true,
          createdBy: creatorId,
          questionCount: selectedQuestions.length,
        },
      });

      await tx.quizQuestion.createMany({
        data: selectedQuestions.map((question, index) => ({
          quizId: createdQuiz.id,
          questionId: question.id,
          questionVersionId: versionsByQuestionId.get(question.id)!.id,
          order: index + 1,
          points: question.points ?? 1,
        })),
      });
      return createdQuiz;
    });

    if (!quiz) {
      throw new BadRequestException('Failed to generate unit quiz');
    }

    await this.assessmentCacheService.invalidateAssessmentCaches(
      [unitId],
      [],
      [quiz.id],
    );
    await this.redisService.set(cacheKey, JSON.stringify(quiz), 3600);
    await this.searchSync.syncEntity('quiz', quiz.id);

    return quiz;
  }

  private async getPublishedQuestionVersions(
    tx: Prisma.TransactionClient,
    questionIds: string[],
  ): Promise<Map<string, { id: string; version: number }>> {
    const uniqueQuestionIds = [...new Set(questionIds)];
    const versions = await tx.questionVersion.findMany({
      where: {
        questionId: { in: uniqueQuestionIds },
        status: 'published',
      },
      orderBy: [{ questionId: 'asc' }, { version: 'desc' }],
      select: { id: true, questionId: true, version: true },
    });
    const byQuestionId = new Map<
      string,
      { id: string; version: number }
    >();
    for (const version of versions) {
      if (!byQuestionId.has(version.questionId)) {
        byQuestionId.set(version.questionId, {
          id: version.id,
          version: version.version,
        });
      }
    }
    if (byQuestionId.size !== uniqueQuestionIds.length) {
      throw new BadRequestException(
        'Every topic quiz question must have a published immutable version',
      );
    }
    return byQuestionId;
  }

  @ApiOperation({ summary: 'Get progress for a topic quiz' })
  async getTopicQuizProgress(userId: string, topicId: string) {
    const topic = await this.prisma.topic.findUnique({
      where: { id: topicId },
      select: { id: true },
    });
    if (!topic)
      throw new NotFoundException(`Topic with ID ${topicId} not found`);

    const progress = await this.analyticsService.getTopicQuizProgress(
      userId,
      topicId,
    );
    return {
      topicId,
      ...progress,
    };
  }

  async startTopicQuizAttempt(
    userId: string,
    topicId: string,
    attemptId: string,
  ): Promise<QuizAttemptStartResult> {
    if (
      typeof attemptId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        attemptId,
      )
    ) {
      throw new BadRequestException('A valid quiz attempt ID is required');
    }

    const topic = await this.getVisibleTopic(topicId);
    const getExistingAttempt = async () => {
      const attempt = await this.prisma.quizAttempt.findUnique({
        where: { id: attemptId },
        include: {
          quiz: {
            select: { id: true, topicPracticeForId: true, showResults: true },
          },
          questionSnapshot: { select: { snapshot: true } },
        },
      });
      if (!attempt) return null;
      if (
        attempt.userId !== userId ||
        attempt.quiz.topicPracticeForId !== topicId
      ) {
        throw new ConflictException(
          'This quiz attempt ID is already associated with another submission',
        );
      }

      const answers = parseStoredQuizAnswers(attempt.answers);
      const snapshot = attempt.questionSnapshot
        ? parseAttemptQuestionSnapshot(attempt.questionSnapshot.snapshot)
        : undefined;
      if (snapshot && snapshot.quizId !== attempt.quiz.id) {
        throw new ConflictException(
          'Stored quiz question snapshot does not match this quiz attempt',
        );
      }
      let questions: AttemptStartQuestion[];
      if (snapshot) {
        questions = snapshot.questions
          .sort((left, right) => left.order - right.order)
          .map(({ question }) => ({
            id: question.id,
            text: question.text,
            type: question.type,
            points: question.points,
            topicIds: question.topicIds,
            options: [...question.options]
              .sort((left, right) => left.order - right.order)
              .map(({ id, text, order }) => ({ id, text, order })),
          }));
      } else {
        const availableQuestions = await this.getQuestionsByTopic(
          topicId,
          false,
        );
        const questionById = new Map(
          availableQuestions.map((question) => [question.id, question]),
        );
        questions = answers.map((answer) => {
          const question = questionById.get(answer.questionId);
          if (!question) {
            throw new ConflictException(
              'The active topic quiz question set has changed. Restart the quiz.',
            );
          }
          return question;
        });
      }

      return {
        attemptId: attempt.id,
        startedAt: attempt.startedAt,
        completedAt: attempt.completedAt,
        questionIds: answers.map(({ questionId }) => questionId),
        questions,
        answers,
        timeLimit: null,
        expiresAt: null,
        showResults: attempt.quiz.showResults,
      } satisfies QuizAttemptStartResult;
    };

    const existingAttempt = await getExistingAttempt();
    if (existingAttempt) return existingAttempt;

    const questions = await this.getQuestionsByTopic(topicId, true, attemptId);
    if (questions.length === 0) {
      throw new NotFoundException('No published quiz questions are available');
    }
    const availableQuestions = await this.getQuestionsByTopic(topicId, false);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const quiz = await this.ensureTopicPracticeQuiz(
          tx,
          topic,
          availableQuestions,
        );
        const racedAttempt = await tx.quizAttempt.findUnique({
          where: { id: attemptId },
        });
        if (racedAttempt) {
          throw new ConflictException(
            'The quiz attempt was started concurrently. Retry to resume it.',
          );
        }

        const versions = await tx.questionVersion.findMany({
          where: {
            questionId: { in: questions.map(({ id }) => id) },
            status: 'published',
          },
          orderBy: [{ questionId: 'asc' }, { version: 'desc' }],
        });
        const versionsByQuestionId = new Map<
          string,
          (typeof versions)[number]
        >();
        for (const version of versions) {
          if (!versionsByQuestionId.has(version.questionId)) {
            versionsByQuestionId.set(version.questionId, version);
          }
        }
        const shuffledQuestions = shuffleArray(questions).map(
          (question, order) => {
            const version = versionsByQuestionId.get(question.id);
            if (!version) {
              throw new ConflictException(
                'A topic quiz question has no published immutable version',
              );
            }
            const versionQuestion = {
              ...question,
              text: version.text,
              type: version.type,
              points: version.points,
              explanation: version.explanation,
            };
            const options = parseQuestionVersionOptions(
              version.id,
              version.optionsSnapshot,
            );
            return {
              question: versionQuestion,
              questionVersionId: version.id,
              order,
              options: shuffleArray(options).map((option, optionOrder) => ({
                ...option,
                order: optionOrder,
              })),
            };
          },
        );
        const startedAt = new Date();
        const answers: StoredQuizAnswer[] = shuffledQuestions.map(
          ({ question }) => ({
            questionId: question.id,
            selectedOption: null,
          }),
        );
        const attempt = await tx.quizAttempt.create({
          data: {
            id: attemptId,
            userId,
            quizId: quiz.id,
            startedAt,
            answers: answers as Prisma.InputJsonValue,
          },
        });
        const questionSnapshot: AttemptQuestionSnapshot = {
          version: 1,
          quizId: quiz.id,
          passingScore: null,
          questions: shuffledQuestions.map(
            ({ question, questionVersionId, order, options }) => ({
            questionId: question.id,
            questionVersionId,
            order,
            points: question.points,
            isRequired: true,
            question: {
              id: question.id,
              text: question.text,
              type: question.type,
              points: question.points,
              topicIds: question.topicIds,
              sourceType: question.sourceType,
              sourceLabel: question.sourceLabel,
              sourceMaterialId: question.sourceMaterialId,
              sourcePage: question.sourcePage,
              originalQuestionNumber: question.originalQuestionNumber,
              options,
            },
          }),
          ),
        };
        await tx.quizAttemptQuestionSnapshot.create({
          data: {
            attemptId: attempt.id,
            snapshot: questionSnapshot,
          },
        });
        return {
          attemptId: attempt.id,
          startedAt,
          completedAt: null,
          questionIds: shuffledQuestions.map(({ question }) => question.id),
          questions: shuffledQuestions.map(({ question, options }) => ({
            ...question,
            options: options.map(({ id, text, order }) => ({
              id,
              text,
              order,
            })),
          })),
          answers,
          timeLimit: null,
          expiresAt: null,
          showResults: quiz.showResults,
        };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const concurrentAttempt = await getExistingAttempt();
        if (concurrentAttempt) return concurrentAttempt;
      }
      throw error;
    }
  }

  @ApiOperation({ summary: 'Submit a topic-level quiz' })
  @ApiResponse({
    status: 200,
    description: 'Topic quiz submitted successfully',
  })
  async submitTopicQuiz(
    userId: string,
    topicId: string,
    attemptId: string | undefined,
    responses: Array<{ questionId: string; selectedAnswers: string[] }>,
  ): Promise<
    | { resultsAvailable: false }
    | {
        score: number;
        feedback: string;
        passed: boolean;
        masteryUnlocked: boolean;
        nextTopicUnlocked: boolean;
        nextTopicId?: string;
        gateDecision?: GateDecision;
        readinessPending?: boolean;
        reviewCardsScheduled: number;
        recommendations?: QuizPerformanceRecommendations;
        recommendationsAvailable: boolean;
        resultsAvailable: true;
      }
  > {
    try {
      if (
        !attemptId ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          attemptId,
        )
      ) {
        throw new BadRequestException(
          'A valid X-Idempotency-Key is required for topic quiz submission',
        );
      }

      const topic = await this.getVisibleTopic(topicId);
      if (
        !Array.isArray(responses) ||
        responses.length === 0 ||
        responses.length > 100 ||
        responses.some((response) => !response || typeof response !== 'object')
      ) {
        throw new BadRequestException(
          'Topic quiz responses must contain 1–100 answer objects',
        );
      }

      const questionIds = responses.map((r) => r.questionId);
      if (
        questionIds.some((id) => typeof id !== 'string' || !id) ||
        new Set(questionIds).size !== questionIds.length
      ) {
        throw new BadRequestException(
          'Topic quiz responses contain invalid or duplicate question IDs',
        );
      }
      const availableQuestionSummaries = await this.getQuestionsByTopic(
        topicId,
        false,
      );
      const availableQuestionIds = availableQuestionSummaries.map(
        ({ id }) => id,
      );
      const expectedQuestionCount = Math.min(
        topic.quizQuestionCount,
        availableQuestionIds.length,
      );
      if (
        questionIds.length !== expectedQuestionCount ||
        questionIds.some((id) => !availableQuestionIds.includes(id))
      ) {
        throw new BadRequestException(
          `This topic quiz requires exactly ${expectedQuestionCount} current question responses`,
        );
      }

      const fetchedQuestions = await this.prisma.question.findMany({
        where: {
          ...this.quizService.getPublicQuestionWhere(),
          id: { in: availableQuestionIds },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      if (fetchedQuestions.length !== availableQuestionIds.length) {
        throw new BadRequestException(
          'Some topic quiz questions are no longer available',
        );
      }
      const versions = await this.prisma.questionVersion.findMany({
        where: {
          questionId: { in: availableQuestionIds },
          status: 'published',
        },
        orderBy: [{ questionId: 'asc' }, { version: 'desc' }],
      });
      const versionsByQuestionId = new Map<
        string,
        (typeof versions)[number]
      >();
      for (const version of versions) {
        if (!versionsByQuestionId.has(version.questionId)) {
          versionsByQuestionId.set(version.questionId, version);
        }
      }
      const versionedQuestions = fetchedQuestions.map((question) => {
        const version = versionsByQuestionId.get(question.id);
        if (!version) {
          throw new BadRequestException(
            `Question ${question.id} has no published immutable version`,
          );
        }
        return {
          ...question,
          text: version.text,
          type: version.type,
          points: version.points,
          explanation: version.explanation,
          options: parseQuestionVersionOptions(
            version.id,
            version.optionsSnapshot,
          ),
        };
      });
      const selectedQuestionIds = new Set(questionIds);
      const selectedQuestions = versionedQuestions.filter((question) =>
        selectedQuestionIds.has(question.id),
      );
      const graded = QuizUtils.gradeOptionQuiz(selectedQuestions, responses);
      const reviewAnswers = graded.responses.map(
        ({ questionId, isCorrect }) => ({
          questionId,
          isCorrect,
        }),
      );
      const requestedAnswerKey = canonicalizeOptionResponses(
        graded.responses.map((response) => ({
          questionId: response.questionId,
          selectedAnswers: response.selectedAnswers,
        })),
      );
      const scorePercentage = graded.percentage;
      const passed = scorePercentage >= DEFAULT_MASTERY_PASSING_THRESHOLD;
      let topicQuiz: {
        quiz: Pick<Quiz, 'id' | 'showResults'>;
        attemptId: string;
      };
      try {
        topicQuiz = await this.prisma.$transaction(async (tx) => {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw<Array<{ id: string }>>`
              SELECT id FROM quiz_attempts WHERE id = ${attemptId} FOR UPDATE
            `;
          }
          const quiz = await this.ensureTopicPracticeQuiz(
            tx,
            topic,
            fetchedQuestions,
          );
          const existingAttempt = await tx.quizAttempt.findUnique({
            where: { id: attemptId },
            include: {
              responses: { select: { questionId: true, answer: true } },
              quiz: { select: { topicPracticeForId: true } },
            },
          });
          if (existingAttempt) {
            if (
              existingAttempt.userId !== userId ||
              existingAttempt.quizId !== quiz.id ||
              existingAttempt.quiz.topicPracticeForId !== topicId
            ) {
              throw new ConflictException(
                'This topic quiz attempt ID is already associated with another submission',
              );
            }
            const existingAnswers = existingAttempt.completedAt
              ? canonicalizeOptionResponses(
                  existingAttempt.responses.map((response) => ({
                    questionId: response.questionId,
                    selectedAnswers: response.answer,
                  })),
                )
              : canonicalizeOptionResponses(
                  parseStoredQuizAnswers(existingAttempt.answers).map(
                    ({ questionId, selectedOption }) => ({
                      questionId,
                      selectedAnswers:
                        typeof selectedOption === 'string'
                          ? [selectedOption]
                          : Array.isArray(selectedOption)
                            ? selectedOption
                            : [],
                    }),
                  ),
                );
            if (existingAnswers !== requestedAnswerKey) {
              throw new ConflictException(
                'The submitted answers do not match the saved quiz attempt',
              );
            }
            if (existingAttempt.completedAt) {
              return { quiz, attemptId: existingAttempt.id };
            }

            const completedAt = new Date();
            await tx.quizAttempt.update({
              where: { id: existingAttempt.id },
              data: {
                completedAt,
                answers: parseStoredQuizAnswers(existingAttempt.answers).map(
                  (answer) => ({
                    questionId: answer.questionId,
                    selectedOption: answer.selectedOption,
                  }),
                ) as Prisma.InputJsonValue,
                score: scorePercentage,
                maxScore: graded.totalPoints,
                percentage: scorePercentage,
                correctAnswers: graded.correctAnswers,
                totalQuestions: selectedQuestions.length,
                isPassed: passed,
              },
            });
            await tx.userResponse.createMany({
              data: graded.responses.map((response) => ({
                userId,
                questionId: response.questionId,
                attemptId: existingAttempt.id,
                answer: response.selectedAnswers,
                isCorrect: response.isCorrect,
                score: response.earnedPoints,
              })),
            });
            await this.incrementQuestionExposures(
              tx,
              graded.responses.map(({ questionId, isCorrect }) => ({
                questionId,
                isCorrect,
              })),
            );
            await tx.userActivity.create({
              data: {
                userId,
                sourceKey: `quiz-attempt:${existingAttempt.id}`,
                type: UserActivityType.QUIZ_ATTEMPT,
                description: `Completed topic quiz: ${topicId}`,
                details: {
                  quizAttemptId: existingAttempt.id,
                  quizId: quiz.id,
                  topicId,
                  score: scorePercentage,
                  passed,
                  totalPoints: graded.totalPoints,
                },
                createdAt: completedAt,
              },
            });
            await writeApplicationOutboxEvent(tx, {
              eventType: 'quiz.submitted',
              aggregateId: existingAttempt.id,
              dedupeKey: `quiz-submitted:${existingAttempt.id}`,
              payload: {
                userId,
                quizId: quiz.id,
                attemptId: existingAttempt.id,
                topicId,
                score: scorePercentage,
                isPassed: passed,
                passingScore: DEFAULT_MASTERY_PASSING_THRESHOLD,
                bktUpdates: graded.responses.map(({ isCorrect }) => ({
                  skillId: topicId,
                  isCorrect,
                })),
                reviewAnswers,
              },
            });
            return { quiz, attemptId: existingAttempt.id };
          }

          const attempt = await tx.quizAttempt.create({
            data: {
              id: attemptId,
              userId,
              quizId: quiz.id,
              completedAt: new Date(),
              score: scorePercentage,
              maxScore: graded.totalPoints,
              percentage: scorePercentage,
              correctAnswers: graded.correctAnswers,
              totalQuestions: selectedQuestions.length,
              isPassed: passed,
            },
          });
          await tx.userResponse.createMany({
            data: graded.responses.map((response) => ({
              userId,
              questionId: response.questionId,
              attemptId: attempt.id,
              answer: response.selectedAnswers,
              isCorrect: response.isCorrect,
              score: response.earnedPoints,
            })),
          });
          await this.incrementQuestionExposures(
            tx,
            graded.responses.map(({ questionId, isCorrect }) => ({
              questionId,
              isCorrect,
            })),
          );
          await tx.userActivity.create({
            data: {
              userId,
              sourceKey: `quiz-attempt:${attempt.id}`,
              type: UserActivityType.QUIZ_ATTEMPT,
              description: `Completed topic quiz: ${topicId}`,
              details: {
                quizAttemptId: attempt.id,
                quizId: quiz.id,
                topicId,
                score: scorePercentage,
                passed,
                totalPoints: graded.totalPoints,
              },
              createdAt: attempt.completedAt ?? new Date(),
            },
          });
          await writeApplicationOutboxEvent(tx, {
            eventType: 'quiz.submitted',
            aggregateId: attempt.id,
            dedupeKey: `quiz-submitted:${attempt.id}`,
            payload: {
              userId,
              quizId: quiz.id,
              attemptId: attempt.id,
              topicId,
              score: scorePercentage,
              isPassed: passed,
              passingScore: DEFAULT_MASTERY_PASSING_THRESHOLD,
              bktUpdates: graded.responses.map(({ isCorrect }) => ({
                skillId: topicId,
                isCorrect,
              })),
              reviewAnswers,
            },
          });
          return { quiz, attemptId: attempt.id };
        });
      } catch (error) {
        if (
          !(error instanceof Prisma.PrismaClientKnownRequestError) ||
          error.code !== 'P2002'
        ) {
          throw error;
        }

        const concurrentAttempt = await this.prisma.quizAttempt.findUnique({
          where: { id: attemptId },
          include: {
            responses: { select: { questionId: true, answer: true } },
            quiz: { select: { topicPracticeForId: true, showResults: true } },
          },
        });
        if (!concurrentAttempt) throw error;
        const concurrentAnswers = canonicalizeOptionResponses(
          concurrentAttempt.responses.map((response) => ({
            questionId: response.questionId,
            selectedAnswers: response.answer,
          })),
        );
        if (
          concurrentAttempt.userId !== userId ||
          concurrentAttempt.quiz.topicPracticeForId !== topicId ||
          concurrentAnswers !== requestedAnswerKey
        ) {
          throw new ConflictException(
            'This topic quiz attempt ID is already associated with another submission',
          );
        }
        topicQuiz = {
          quiz: {
            id: concurrentAttempt.quizId,
            showResults: concurrentAttempt.quiz.showResults,
          },
          attemptId: concurrentAttempt.id,
        };
      }
      let recommendations: QuizPerformanceRecommendations | undefined;
      try {
        recommendations = await this.recommendationService.recommendForAnswers(
          userId,
          {
            topicId,
            unitId: topic.unitId,
            courseId: topic.unit.course.id,
          },
          reviewAnswers,
          topicQuiz.attemptId,
        );
      } catch (error) {
        this.logger.error(
          `Topic quiz attempt ${topicQuiz.attemptId} was persisted, but recommendations could not be generated: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      let reviewCardsScheduled = 0;
      try {
        reviewCardsScheduled =
          await this.quizReviewIngestionService.recordTopicQuizReviews(
            userId,
            topicId,
            reviewAnswers,
            topicQuiz.attemptId,
          );
      } catch (error) {
        this.logger.warn(
          `Topic quiz ${topicQuiz.quiz.id} was recorded, but its review cards could not be scheduled: ${String(error)}`,
        );
      }
      let readinessPending = false;
      try {
        for (const [index, response] of graded.responses.entries()) {
          await this.analyticsService.updateBktForAssessment(
            userId,
            topicId,
            response.isCorrect,
            `quiz-attempt:${topicQuiz.attemptId}:bkt:${index}`,
          );
        }
      } catch (error) {
        readinessPending = true;
        this.logger.warn(
          `Quiz attempt ${topicQuiz.attemptId} was saved, but its readiness estimate is still updating: ${String(error)}`,
        );
      }
      const mastery = await this.masteryGateService.onQuizComplete(
        userId,
        topicId,
        topicQuiz.attemptId,
      );

      if (!topicQuiz.quiz.showResults) {
        return { resultsAvailable: false };
      }

      return {
        score: scorePercentage,
        feedback: passed
          ? `Great job! You scored ${scorePercentage}%`
          : `You scored ${scorePercentage}%. Keep practicing!`,
        passed,
        masteryUnlocked: mastery.masteryUnlocked,
        nextTopicUnlocked: mastery.nextTopicUnlocked,
        nextTopicId: mastery.nextTopicId,
        gateDecision: readinessPending ? undefined : mastery.gateDecision,
        ...(readinessPending ? { readinessPending: true } : {}),
        reviewCardsScheduled,
        ...(recommendations ? { recommendations } : {}),
        recommendationsAvailable: recommendations !== undefined,
        resultsAvailable: true,
      };
    } catch (error) {
      this.logger.error(`Error submitting topic quiz: ${String(error)}`);
      throw error;
    }
  }

  async syncOfflinePracticeAttempt(
    userId: string,
    topicId: string,
    attemptId: string,
    responses: Array<{ questionId: string; selectedAnswers: string[] }>,
  ): Promise<{
    attemptId: string;
    score: number;
    validatedAt: Date;
    formative: true;
  }> {
    if (typeof attemptId !== 'string' || !attemptId.trim()) {
      throw new BadRequestException('An offline attempt ID is required');
    }
    if (
      !Array.isArray(responses) ||
      responses.length === 0 ||
      responses.length > 100
    ) {
      throw new BadRequestException(
        'Practice responses must contain 1–100 answers',
      );
    }
    if (
      responses.some(
        (response) =>
          !response || typeof response !== 'object' || Array.isArray(response),
      )
    ) {
      throw new BadRequestException('Practice responses must be objects');
    }

    const questionIds = responses.map((response) => response.questionId);
    if (
      questionIds.some(
        (questionId) => typeof questionId !== 'string' || !questionId,
      ) ||
      new Set(questionIds).size !== questionIds.length
    ) {
      throw new BadRequestException(
        'Practice responses contain invalid or duplicate question IDs',
      );
    }

    const topic = await this.getVisibleTopic(topicId);
    const availableQuestionSummaries = await this.getQuestionsByTopic(
      topicId,
      false,
    );
    const availableQuestionIds = availableQuestionSummaries.map(({ id }) => id);
    const expectedQuestionCount = Math.min(
      topic.quizQuestionCount,
      availableQuestionIds.length,
    );
    if (
      questionIds.length !== expectedQuestionCount ||
      questionIds.some(
        (questionId) => !availableQuestionIds.includes(questionId),
      )
    ) {
      throw new BadRequestException(
        `This topic practice attempt requires exactly ${expectedQuestionCount} current question responses`,
      );
    }

    const questions = await this.prisma.question.findMany({
      where: {
        ...this.quizService.getPublicQuestionWhere(),
        id: { in: availableQuestionIds },
      },
      include: { options: { select: { id: true, isCorrect: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    if (questions.length !== availableQuestionIds.length) {
      throw new BadRequestException(
        'Some topic practice questions are no longer available',
      );
    }

    const selectedQuestionIds = new Set(questionIds);
    const selectedQuestions = questions.filter((question) =>
      selectedQuestionIds.has(question.id),
    );
    const graded = QuizUtils.gradeOptionQuiz(selectedQuestions, responses);
    const normalizedResponses = graded.responses.map((response) => ({
      questionId: response.questionId,
      selectedAnswers: [...response.selectedAnswers].sort(),
    }));
    const score = graded.percentage;
    const usingTransaction =
      typeof this.prisma?.$transaction === 'function' &&
      typeof this.prisma?.offlinePracticeAttempt?.upsert === 'function';

    const attempt = await (usingTransaction
      ? this.prisma.$transaction(async (tx: any) => {
          const storedAttempt = await tx.offlinePracticeAttempt.upsert({
            where: { id: attemptId },
            create: {
              id: attemptId,
              userId,
              topicId,
              responses: normalizedResponses as Prisma.InputJsonValue,
              score,
            },
            update: {},
            select: {
              id: true,
              userId: true,
              topicId: true,
              responses: true,
              score: true,
              validatedAt: true,
            },
          });
          const storedAnswerKey = canonicalizeOptionResponses(
            storedAttempt.responses,
          );
          const requestedAnswerKey =
            canonicalizeOptionResponses(normalizedResponses);
          if (
            storedAttempt.userId !== userId ||
            storedAttempt.topicId !== topicId ||
            storedAnswerKey !== requestedAnswerKey
          ) {
            throw new ConflictException(
              'This offline attempt ID is already associated with another submission',
            );
          }

          const hasTopicQuizSupport =
            !!tx.quiz &&
            typeof tx.quiz.upsert === 'function' &&
            !!tx.quizQuestion &&
            typeof tx.quizQuestion.findMany === 'function';
          const topicQuiz = hasTopicQuizSupport
            ? await this.ensureTopicPracticeQuiz(
                tx,
                topic ?? { id: topicId, name: topicId, unitId: '' },
                questions,
              )
            : null;
          const existingQuizAttempt =
            tx.quizAttempt && typeof tx.quizAttempt.findUnique === 'function'
              ? await tx.quizAttempt.findUnique({
                  where: { id: attemptId },
                  include: {
                    responses: { select: { questionId: true, answer: true } },
                  },
                })
              : null;
          const isNewQuizAttempt = !existingQuizAttempt;
          if (existingQuizAttempt) {
            const existingAnswers = canonicalizeOptionResponses(
              existingQuizAttempt.responses.map((response: any) => ({
                questionId: response.questionId,
                selectedAnswers: response.answer,
              })),
            );
            if (
              existingQuizAttempt.userId !== userId ||
              (!topicQuiz && existingQuizAttempt.quizId !== undefined) ||
              (topicQuiz && existingQuizAttempt.quizId !== topicQuiz.id) ||
              existingAnswers !== requestedAnswerKey
            ) {
              throw new ConflictException(
                'This offline attempt ID is already associated with another quiz attempt',
              );
            }
          } else if (
            tx.quizAttempt &&
            typeof tx.quizAttempt.create === 'function' &&
            topicQuiz
          ) {
            await tx.quizAttempt.create({
              data: {
                id: attemptId,
                userId,
                quizId: topicQuiz.id,
                completedAt: storedAttempt.validatedAt,
                score,
                percentage: score,
                maxScore: graded.totalPoints,
                correctAnswers: graded.correctAnswers,
                totalQuestions: graded.responses.length,
                isPassed: score >= (topicQuiz.passingScore ?? 70),
              },
            });
            if (
              tx.userResponse &&
              typeof tx.userResponse.createMany === 'function'
            ) {
              await tx.userResponse.createMany({
                data: graded.responses.map((response) => ({
                  userId,
                  questionId: response.questionId,
                  attemptId,
                  answer: response.selectedAnswers,
                  isCorrect: response.isCorrect,
                  score: response.earnedPoints,
                })),
              });
            }
          }
          return { storedAttempt, topicQuiz, isNewQuizAttempt };
        })
      : (async () => {
          const storedAttempt = await this.prisma.offlinePracticeAttempt.upsert(
            {
              where: { id: attemptId },
              create: {
                id: attemptId,
                userId,
                topicId,
                responses: normalizedResponses,
                score,
              },
              update: {},
              select: {
                id: true,
                userId: true,
                topicId: true,
                responses: true,
                score: true,
                validatedAt: true,
              },
            },
          );
          const storedAnswerKey = canonicalizeOptionResponses(
            storedAttempt.responses,
          );
          const requestedAnswerKey =
            canonicalizeOptionResponses(normalizedResponses);
          if (
            storedAttempt.userId !== userId ||
            storedAttempt.topicId !== topicId ||
            storedAnswerKey !== requestedAnswerKey
          ) {
            throw new ConflictException(
              'This offline attempt ID is already associated with another submission',
            );
          }
          return {
            storedAttempt,
            topicQuiz: null,
            isNewQuizAttempt: false,
          };
        })());

    if (attempt.isNewQuizAttempt && attempt.topicQuiz) {
      await this.analyticsService.generateAnalytics(
        userId,
        attempt.topicQuiz.id,
      );
      for (const [index, answer] of graded.responses.entries()) {
        void this.analyticsService
          .updateBktForAssessment(
            userId,
            topicId,
            answer.isCorrect,
            `offline-practice:${attemptId}:bkt:${index}`,
          )
          .catch((error) =>
            this.logger.warn(
              `Could not update topic mastery for ${topicId}: ${String(error)}`,
            ),
          );
      }
      try {
        await this.quizReviewIngestionService.recordTopicQuizReviews(
          userId,
          topicId,
          graded.responses.map(({ questionId, isCorrect }) => ({
            questionId,
            isCorrect,
          })),
          attemptId,
        );
      } catch (error) {
        this.logger.warn(
          `Offline quiz ${attemptId} was recorded, but its review cards could not be scheduled: ${String(error)}`,
        );
      }
    }

    return {
      attemptId: attempt.storedAttempt.id,
      score: attempt.storedAttempt.score,
      validatedAt: attempt.storedAttempt.validatedAt,
      formative: true,
    };
  }
}
