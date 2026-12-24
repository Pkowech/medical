import {
  Injectable,
  Logger,
  Inject,
  OnModuleInit,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientGrpc } from '@nestjs/microservices';
import { RedisService } from '#infrastructure/redis/redis.service';
import { firstValueFrom, timeout, Observable } from 'rxjs';
import { retry } from 'rxjs/operators';
import { AnalyticsService } from '#infrastructure/grpc/analytics.client';
import { PerformanceMetricsService } from '#infrastructure/monitoring/performance-metrics.service';
import { DistributedTracingService } from '#infrastructure/monitoring/distributed-tracing.service';
import { RequestDeduplicationService } from './request-deduplication.service';
import {
  PerformanceAnalyticsDto,
  SubmitAnswerDto,
  AdaptiveQuizSession,
  UserPerformanceProfileDto,
} from '#common/dto';
import type {
  AssessmentPerformanceAnalyticsResponse,
  GetExamPaperAnalyticsResponse,
} from '../../../generated/grpc/analytics';
import { getErrorMessage } from '#common/utils/error.utils';
import { selectTrainingFeatureSnapshot } from '../utils/training-data-export';

import {
  ANALYTICS_CACHE_CONFIG,
  ANALYTICS_METRICS_CONFIG,
} from './analytics-cache.constants';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';
import { PredictionValidatorService } from './prediction-validator.service';
import { LearningAnalyticsService } from './learning-analytics.service';
import { QuizUtils } from '#common/utils/quiz.utils';
import { v4 as uuidv4 } from 'uuid';
import {
  Option,
  Question,
  Prisma,
  QuestionCategory,
  QuestionType,
  UserActivityType,
} from '@prisma/client';

const MASTERY_STALE_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

function normalizeGrpcNumber(value: unknown, field: string): number {
  let number: number;
  if (typeof value === 'number') {
    number = value;
  } else if (typeof value === 'bigint' || typeof value === 'string') {
    number = Number(value);
  } else if (value && typeof value === 'object') {
    const longValue = value as Record<string, unknown>;
    if (typeof longValue.toNumber === 'function') {
      number = (longValue.toNumber as () => number).call(value);
    } else if (
      typeof longValue.low === 'number' &&
      typeof longValue.high === 'number'
    ) {
      const high = longValue.unsigned ? longValue.high >>> 0 : longValue.high;
      number = high * 0x1_0000_0000 + (longValue.low >>> 0);
    } else {
      throw new TypeError(`Invalid numeric value received for ${field}`);
    }
  } else {
    throw new TypeError(`Invalid numeric value received for ${field}`);
  }

  if (!Number.isFinite(number)) {
    throw new TypeError(`Non-finite numeric value received for ${field}`);
  }
  return number;
}

type AdaptiveQuestionWithOptions = Question & { options: Option[] };

function isAdaptiveQuizSession(value: unknown): value is AdaptiveQuizSession {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const session = value as Record<string, unknown>;
  return (
    typeof session.sessionId === 'string' &&
    typeof session.userId === 'string' &&
    Array.isArray(session.questions) &&
    session.questions.every(
      (question) =>
        Boolean(question) &&
        typeof question === 'object' &&
        typeof (question as Record<string, unknown>).id === 'string',
    ) &&
    Array.isArray(session.responses) &&
    session.responses.every(
      (response) =>
        Boolean(response) &&
        typeof response === 'object' &&
        typeof (response as Record<string, unknown>).questionId === 'string',
    ) &&
    typeof session.currentQuestionIndex === 'number' &&
    typeof session.userAbility === 'number' &&
    typeof session.confidenceInterval === 'number' &&
    typeof session.targetPrecision === 'number' &&
    typeof session.isComplete === 'boolean' &&
    typeof session.finalScore === 'number' &&
    Array.isArray(session.recommendations)
  );
}

/**
 * AssessmentAnalyticsService
 *
 * Domain-specific service for assessment and quiz-related analytics operations.
 * Provides performance predictions, BKT (Bayesian Knowledge Tracing) updates,
 * and assessment-specific analytics and recommendations.
 * Proxies assessment analytics to the Rust service over gRPC.
 *
 * Used by:
 * - assessment-recommendations.service.ts (personalized assessment recommendations)
 * - adaptive-quiz.service.ts (adaptive quiz performance tracking and BKT updates)
 * - quiz.service.ts (quiz submissions and analytics)
 */
@Injectable()
export class AssessmentAnalyticsService implements OnModuleInit {
  private readonly logger = new Logger(AssessmentAnalyticsService.name);
  private readonly cacheTtl = 3600;
  private readonly grpcTimeoutMs = Number(
    process.env.RUST_GRPC_TIMEOUT_MS || 5000,
  );
  private readonly grpcRetries = Number(process.env.RUST_GRPC_RETRIES || 2);

  private analyticsServiceGrpc!: AnalyticsService;

  constructor(
    private readonly redisService: RedisService,
    @Inject('ANALYTICS_PACKAGE') private readonly client: ClientGrpc,
    private readonly requestDeduplicationService: RequestDeduplicationService,
    private readonly performanceMetrics: PerformanceMetricsService,
    private readonly tracingService: DistributedTracingService,
    private readonly prisma: PrismaService,
    private readonly predictionValidator: PredictionValidatorService,
    private readonly learningAnalyticsService: LearningAnalyticsService,
  ) {}

  /**
   * Call gRPC with configurable timeout and retry (used for adaptive flows)
   */
  private async callGrpcWithTimeout<T>(
    obs: Observable<T>,
    timeoutMs: number,
  ): Promise<T> {
    return firstValueFrom(
      obs.pipe(
        timeout(timeoutMs),
        retry({ count: this.grpcRetries, delay: 500 }),
      ),
    );
  }

  private parseAdaptiveSession(
    value: Prisma.JsonValue | null,
  ): AdaptiveQuizSession | undefined {
    return isAdaptiveQuizSession(value) ? value : undefined;
  }

  private async assertNoHiddenResults(
    userId: string,
    assessmentId?: string,
  ): Promise<void> {
    const hiddenAttempt = await this.prisma.quizAttempt.findFirst({
      where: {
        userId,
        completedAt: { not: null },
        quiz: {
          is: {
            showResults: false,
            ...(assessmentId ? { id: assessmentId } : {}),
          },
        },
      },
      select: { id: true },
    });
    if (hiddenAttempt) {
      throw new ConflictException(
        'Assessment performance results are not available yet',
      );
    }
  }

  private async cacheAdaptiveSession(
    session: AdaptiveQuizSession,
  ): Promise<void> {
    try {
      const key = ANALYTICS_CACHE_CONFIG.ASSESSMENT.ADAPTIVE_SESSION(
        session.userId,
        session.sessionId,
      );
      await this.redisService.set(key, JSON.stringify(session), 30 * 60);
    } catch (error) {
      this.logger.warn(
        `Could not cache adaptive quiz session ${session.sessionId}: ${getErrorMessage(error)}`,
      );
    }
  }

  private async enqueueAdaptiveBktUpdates(
    transaction: Prisma.TransactionClient,
    session: AdaptiveQuizSession,
    question: AdaptiveQuestionWithOptions,
    isCorrect: boolean,
  ): Promise<void> {
    for (const skillId of question.topicIds) {
      const eventId = `adaptive-quiz:${session.sessionId}:${question.id}:${skillId}`;
      await writeApplicationOutboxEvent(transaction, {
        eventType: 'adaptive-answer.submitted',
        aggregateId: session.sessionId,
        dedupeKey: eventId,
        payload: {
          userId: session.userId,
          skillId,
          isCorrect,
          eventId,
        },
      });
    }
  }

  private async loadAdaptiveSession(
    userId: string,
    sessionId: string,
  ): Promise<AdaptiveQuizSession | undefined> {
    const attempt = await this.prisma.quizAttempt.findFirst({
      where: { id: sessionId, userId },
      select: { adaptiveState: true },
    });
    const session = this.parseAdaptiveSession(attempt?.adaptiveState ?? null);
    return session?.userId === userId && session.sessionId === sessionId
      ? session
      : undefined;
  }

  // ----------------- Adaptive quiz helpers (migrated from AdaptiveQuizAnalyticsService) -----------------

  async startAdaptiveQuiz(
    userId: string,
    courseId?: string,
    unitId?: string,
  ): Promise<AdaptiveQuizSession> {
    if (unitId) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: unitId },
        select: {
          id: true,
          courseId: true,
          isPublished: true,
          course: { select: { status: true } },
        },
      });
      if (!unit) throw new NotFoundException(`Unit ${unitId} not found`);
      if (!unit.isPublished || unit.course.status !== 'published') {
        throw new NotFoundException(`Published unit ${unitId} not found`);
      }
      if (courseId && courseId !== unit.courseId) {
        throw new BadRequestException(
          'The selected unit does not belong to the course',
        );
      }
      courseId = unit.courseId;
    } else if (courseId) {
      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
        select: { id: true, status: true },
      });
      if (!course) throw new NotFoundException(`Course ${courseId} not found`);
      if (course.status !== 'published') {
        throw new NotFoundException(`Published course ${courseId} not found`);
      }
    }

    const startTime = Date.now();
    const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.ADAPTIVE_QUIZ(
      userId,
      courseId,
      unitId,
    );
    const dedupKey = ANALYTICS_CACHE_CONFIG.DEDUP(cacheKey);

    const activeAttempts = await this.prisma.quizAttempt.findMany({
      where: { userId, completedAt: null, quiz: { isAdaptive: true } },
      orderBy: { startedAt: 'desc' },
      take: 50,
      select: { adaptiveState: true },
    });
    for (const attempt of activeAttempts) {
      const session = this.parseAdaptiveSession(attempt.adaptiveState);
      if (
        !session ||
        session.isComplete ||
        session.courseId !== courseId ||
        session.unitId !== unitId
      ) {
        continue;
      }
      const safeQuestions = Array.isArray(session.questions)
        ? session.questions
        : [];
      const visibleQuestions = await Promise.all(
        safeQuestions.map((question) =>
          this.isAdaptiveQuestionVisible(question.id, session),
        ),
      );
      if (visibleQuestions.every(Boolean)) {
        this.logger.log(
          `Resuming persisted adaptive session for user ${userId}`,
        );
        await this.cacheAdaptiveSession(session);
        return session;
      }
      throw new NotFoundException(
        'The active adaptive quiz is no longer available for its content scope.',
      );
    }

    return await this.requestDeduplicationService.executeWithDedup(
      dedupKey,
      async () => {
        const userAbility = await this.callGrpcWithTimeout(
          this.analyticsServiceGrpc.getUserAbility({ userId }),
          this.grpcTimeoutMs,
        );
        const sessionId = uuidv4();
        const session: AdaptiveQuizSession = {
          sessionId,
          userId,
          courseId,
          unitId,
          questions: [],
          currentQuestionIndex: 0,
          userAbility: userAbility.estimatedAbility,
          confidenceInterval: 2.0,
          targetPrecision: 0.3,
          responses: [],
          isComplete: false,
          finalScore: 0,
          recommendations: [],
        };

        const grpcResp = await this.callGrpcWithTimeout(
          this.analyticsServiceGrpc.getNextAdaptiveQuestion({
            userId,
            topicId: '',
            courseId: session.courseId ?? '',
            unitId: session.unitId ?? '',
          }),
          this.grpcTimeoutMs,
        );
        const initialQuestion = grpcResp.questionId
          ? await this.findAdaptiveQuestion(grpcResp.questionId, session)
          : null;
        if (!initialQuestion) {
          throw new NotFoundException(
            'Rust analytics returned no eligible question for this assessment scope',
          );
        }
        session.questions.push(initialQuestion);

        await this.prisma.$transaction(async (tx) => {
          const quiz = await tx.quiz.create({
            data: {
              title: 'Adaptive quiz session',
              description: 'Private adaptive assessment session',
              unitId,
              questionCount: 0,
              maxAttempts: 1,
              isAdaptive: true,
              isPublished: false,
              createdBy: userId,
            },
          });
          await tx.quizAttempt.create({
            data: {
              id: sessionId,
              userId,
              quizId: quiz.id,
              startedAt: new Date(),
              totalQuestions: 0,
              answers: [],
              adaptiveState: JSON.parse(JSON.stringify(session)),
            },
          });
        });

        await this.cacheAdaptiveSession(session);

        await this.performanceMetrics.recordMetric({
          endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
          method: 'startAdaptiveQuiz',
          provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
          userId,
          responseTimeMs: Date.now() - startTime,
          cacheHit: false,
          success: true,
          timestamp: new Date(),
        });

        this.logger.log(
          `Started adaptive quiz session ${sessionId} for user ${userId}`,
        );
        return session;
      },
    );
  }

  async submitAnswer(
    sessionId: string,
    dto: SubmitAnswerDto,
    confidence: number = 3,
  ): Promise<{
    isCorrect: boolean;
    explanation: string;
    nextQuestion?: Question;
    isComplete: boolean;
    session: AdaptiveQuizSession;
  }> {
    const startTime = Date.now();
    const session = await this.loadAdaptiveSession(dto.userId, sessionId);
    if (!session) {
      throw new NotFoundException(
        `Quiz session ${sessionId} not found for user ${dto.userId}`,
      );
    }
    const safeQuestions = Array.isArray(session.questions)
      ? session.questions
      : [];
    const visibleQuestions = await Promise.all(
      safeQuestions.map((question) =>
        this.isAdaptiveQuestionVisible(question.id, session),
      ),
    );
    if (!visibleQuestions.every(Boolean)) {
      throw new NotFoundException(
        'This adaptive quiz is no longer available for its content scope',
      );
    }

    try {
      const priorResponse = session.responses.find(
        (response) => response.questionId === dto.questionId,
      );
      if (priorResponse) {
        if (priorResponse.selectedOptionId !== dto.answerData) {
          throw new ConflictException(
            'This adaptive question has already been answered',
          );
        }
        const answeredQuestion = safeQuestions.find(
          (question) => question.id === dto.questionId,
        );
        if (!answeredQuestion) {
          throw new NotFoundException(
            'The answered question is no longer available',
          );
        }
        const nextQuestion = session.isComplete
          ? undefined
          : (safeQuestions[session.currentQuestionIndex] as
              Question | undefined);
        await this.cacheAdaptiveSession(session);
        return {
          isCorrect: priorResponse.isCorrect,
          explanation: answeredQuestion.explanation || '',
          nextQuestion,
          isComplete: session.isComplete,
          session,
        };
      }

      const currentQuestionIndex = Number.isInteger(
        session.currentQuestionIndex,
      )
        ? session.currentQuestionIndex
        : 0;
      const currentQuestion = safeQuestions[currentQuestionIndex] as
        AdaptiveQuestionWithOptions | undefined;
      if (!currentQuestion || currentQuestion.id !== dto.questionId) {
        throw new BadRequestException(
          `Question ${dto.questionId} is not the current question in this session`,
        );
      }

      if (
        typeof dto.answerData !== 'string' ||
        !currentQuestion.options?.some((option) => option.id === dto.answerData)
      ) {
        throw new BadRequestException(
          'The selected option does not belong to the current question',
        );
      }
      const selectedOptionId = dto.answerData;
      const gradingResult = QuizUtils.gradeAnswer(
        currentQuestion,
        selectedOptionId,
      );

      const responseTime = dto.timeSpentSeconds ?? 0;
      const nextSession: AdaptiveQuizSession = {
        ...session,
        questions: [...safeQuestions],
        responses: [
          ...session.responses,
          {
            questionId: dto.questionId,
            isCorrect: gradingResult.isCorrect,
            responseTime,
            confidence,
            selectedOptionId,
          },
        ],
        userAbility: QuizUtils.updateUserAbility(
          session.userAbility,
          {
            difficultyIndex: currentQuestion.difficultyIndex || 0,
            discrimination: currentQuestion.discrimination || 1,
            guessing: currentQuestion.guessing || 0.25,
          },
          gradingResult.isCorrect,
        ),
        confidenceInterval: QuizUtils.updateConfidenceInterval(
          session.confidenceInterval,
          currentQuestion.discrimination || 1,
        ),
        currentQuestionIndex: currentQuestionIndex + 1,
      };

      const shouldContinue = this.shouldContinueQuiz(nextSession);
      let nextQuestion: Question | undefined;
      if (shouldContinue) {
        const grpcResp = await this.callGrpcWithTimeout(
          this.analyticsServiceGrpc.getNextAdaptiveQuestion({
            userId: session.userId,
            topicId: '',
            courseId: session.courseId ?? '',
            unitId: session.unitId ?? '',
          }),
          this.grpcTimeoutMs,
        );
        if (grpcResp.questionId) {
          nextQuestion =
            (await this.findAdaptiveQuestion(
              grpcResp.questionId,
              nextSession,
            )) || undefined;
        }
        void this.performanceMetrics
          .recordMetric({
            endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
            method: 'submitAnswer/getNextAdaptiveQuestion',
            provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
            userId: session.userId,
            responseTimeMs: Date.now() - startTime,
            cacheHit: false,
            success: true,
            timestamp: new Date(),
          })
          .catch((error) =>
            this.logger.warn(
              `Could not record adaptive quiz metric: ${getErrorMessage(error)}`,
            ),
          );
        if (!nextQuestion) nextSession.isComplete = true;
        else nextSession.questions.push(nextQuestion);
      } else {
        nextSession.isComplete = true;
      }

      const responseWhere = {
        userId: session.userId,
        questionId: dto.questionId,
        attemptId: session.sessionId,
      };
      const responseSelect = {
        answer: true,
        isCorrect: true,
        responseTime: true,
      } satisfies Prisma.UserResponseSelect;
      let committed: {
        session: AdaptiveQuizSession;
        isCorrect: boolean;
      };
      try {
        committed = await this.prisma.$transaction(
          async (tx) => {
            const attempt = await tx.quizAttempt.findFirst({
              where: {
                id: session.sessionId,
                userId: session.userId,
                completedAt: null,
              },
              select: { adaptiveState: true },
            });
            const currentSession = this.parseAdaptiveSession(
              attempt?.adaptiveState ?? null,
            );
            if (!currentSession) {
              throw new NotFoundException(
                `Quiz session ${session.sessionId} has no durable state`,
              );
            }

            const existingResponse = await tx.userResponse.findFirst({
              where: responseWhere,
              select: responseSelect,
            });
            if (existingResponse) {
              if (existingResponse.answer !== selectedOptionId) {
                throw new ConflictException(
                  'This adaptive question has already been answered',
                );
              }
              const prior = currentSession.responses.find(
                (response) => response.questionId === dto.questionId,
              );
              if (prior) {
                return {
                  session: currentSession,
                  isCorrect: prior.isCorrect,
                };
              }
            } else if (
              currentSession.currentQuestionIndex !== currentQuestionIndex ||
              currentSession.questions[currentQuestionIndex]?.id !==
                dto.questionId
            ) {
              throw new ConflictException(
                'The adaptive quiz advanced on another request. Reload the session.',
              );
            }

            const persistedResponse =
              existingResponse ??
              (await tx.userResponse.create({
                data: {
                  ...responseWhere,
                  answer: selectedOptionId,
                  isCorrect: gradingResult.isCorrect,
                  responseTime,
                  createdAt: new Date(),
                },
                select: responseSelect,
              }));
            if (persistedResponse.answer !== selectedOptionId) {
              throw new ConflictException(
                'This adaptive question has already been answered',
              );
            }

            await tx.quizAttempt.update({
              where: { id: session.sessionId },
              data: {
                adaptiveState: JSON.parse(JSON.stringify(nextSession)),
              },
            });
            await this.enqueueAdaptiveBktUpdates(
              tx,
              nextSession,
              currentQuestion,
              persistedResponse.isCorrect,
            );
            return {
              session: nextSession,
              isCorrect: persistedResponse.isCorrect,
            };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
      } catch (error) {
        const isSerializationConflict =
          error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 'P2034';
        if (!isSerializationConflict) throw error;

        const latestSession = await this.loadAdaptiveSession(
          session.userId,
          session.sessionId,
        );
        const concurrentResponse = latestSession?.responses.find(
          (response) => response.questionId === dto.questionId,
        );
        if (
          !latestSession ||
          !concurrentResponse ||
          concurrentResponse.selectedOptionId !== selectedOptionId
        ) {
          throw new ConflictException(
            'The adaptive quiz changed concurrently. Reload the session.',
          );
        }
        committed = {
          session: latestSession,
          isCorrect: concurrentResponse.isCorrect,
        };
      }
      const committedSession = committed.session;
      const isCorrect = committed.isCorrect;

      await this.cacheAdaptiveSession(committedSession);
      const resolvedNextQuestion = committedSession.isComplete
        ? undefined
        : (committedSession.questions[committedSession.currentQuestionIndex] as
            Question | undefined);

      return {
        isCorrect,
        explanation: currentQuestion.explanation || '',
        nextQuestion: resolvedNextQuestion,
        isComplete: committedSession.isComplete,
        session: committedSession,
      };
    } catch (error) {
      this.logger.error(
        `Error processing answer for session ${sessionId}: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async finalizeSession(session: AdaptiveQuizSession): Promise<void> {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const attempt = await tx.quizAttempt.findFirst({
            where: { id: session.sessionId, userId: session.userId },
            select: {
              id: true,
              quizId: true,
              completedAt: true,
              adaptiveState: true,
              quiz: {
                select: {
                  topicId: true,
                  unit: { select: { courseId: true } },
                },
              },
            },
          });
          if (!attempt) {
            throw new NotFoundException(
              `Adaptive quiz attempt ${session.sessionId} was not found`,
            );
          }
          if (attempt.completedAt) return;

          const persistedSession = this.parseAdaptiveSession(
            attempt.adaptiveState,
          );
          if (!persistedSession) {
            throw new ConflictException(
              'The adaptive quiz has no durable session state to finalize.',
            );
          }
          if (!persistedSession.isComplete) {
            throw new ConflictException(
              'The adaptive quiz cannot be finalized before its last answer.',
            );
          }

          const responses = persistedSession.responses;
          const correct = responses.filter(
            (response) => response.isCorrect,
          ).length;
          const finalScore =
            responses.length > 0 ? (correct / responses.length) * 100 : 0;
          const completedAt = new Date();

          await tx.quizAttempt.update({
            where: { id: attempt.id },
            data: {
              answers: responses,
              score: finalScore,
              maxScore: 100,
              percentage: finalScore,
              timeTaken: responses.reduce(
                (sum, response) => sum + response.responseTime,
                0,
              ),
              isPassed: finalScore >= 70,
              correctAnswers: correct,
              totalQuestions: responses.length,
              completedAt,
              adaptiveState: Prisma.DbNull,
            },
          });
          await tx.quiz.update({
            where: { id: attempt.quizId },
            data: { questionCount: responses.length },
          });
          await tx.userActivity.createMany({
            data: [
              {
                userId: session.userId,
                sourceKey: `quiz-attempt:${attempt.id}`,
                type: UserActivityType.QUIZ_ATTEMPT,
                description: 'Completed adaptive quiz',
                details: {
                  quizAttemptId: attempt.id,
                  score: finalScore,
                  correctAnswers: correct,
                  totalQuestions: responses.length,
                  occurredAt: completedAt.toISOString(),
                },
                createdAt: completedAt,
              },
            ],
            skipDuplicates: true,
          });
          const attemptData = {
            sourceId: attempt.id,
            score: finalScore,
            maxScore: 100,
            passed: finalScore >= 70,
            progressPercentage: 100,
            timeSpentMinutes: Math.ceil(
              responses.reduce((sum, response) => sum + response.responseTime, 0) / 60,
            ),
            timestamp: completedAt.toISOString(),
          };
          await writeApplicationOutboxEvent(tx, {
            eventType: 'assessment.completed',
            aggregateId: `${session.userId}:${attempt.quizId}`,
            dedupeKey: `assessment.completed:${attempt.id}`,
            payload: {
              userId: session.userId,
              assessmentId: attempt.quizId,
              courseId: attempt.quiz.unit?.courseId,
              topicId: attempt.quiz.topicId ?? undefined,
              score: finalScore,
              maxScore: 100,
              timestamp: completedAt.toISOString(),
              attemptData,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      try {
        await this.redisService.del(
          ANALYTICS_CACHE_CONFIG.ASSESSMENT.ADAPTIVE_SESSION(
            session.userId,
            session.sessionId,
          ),
        );
      } catch (error) {
        this.logger.warn(
          `Could not clear cached adaptive quiz session ${session.sessionId}: ${getErrorMessage(error)}`,
        );
      }
      this.logger.log(`Finalized session ${session.sessionId}`);
    } catch (error) {
      this.logger.error(`Error finalizing session: ${getErrorMessage(error)}`);
      throw error;
    }
  }

  private shouldContinueQuiz(session: AdaptiveQuizSession): boolean {
    const responses = Array.isArray(session.responses) ? session.responses : [];
    const currentConfidenceInterval =
      typeof session.confidenceInterval === 'number'
        ? session.confidenceInterval
        : Number.POSITIVE_INFINITY;
    const targetPrecision =
      typeof session.targetPrecision === 'number' ? session.targetPrecision : 0;

    return (
      responses.length < 20 &&
      (responses.length < 5 || currentConfidenceInterval > targetPrecision)
    );
  }

  async getSession(
    userId: string,
    sessionId: string,
  ): Promise<AdaptiveQuizSession | undefined> {
    const session = await this.loadAdaptiveSession(userId, sessionId);
    if (session) await this.cacheAdaptiveSession(session);
    return session;
  }

  async invalidateUserProfile(userId: string): Promise<void> {
    await this.redisService.del(`user_profile:${userId}`);
  }

  async getNextAdaptiveQuestion(userId: string): Promise<{
    questionId: string;
    recommendedDifficulty: number;
  }> {
    const startTime = Date.now();
    const grpcResp = await this.callGrpcWithTimeout(
      this.analyticsServiceGrpc.getNextAdaptiveQuestion({
        userId,
        topicId: '',
        courseId: '',
        unitId: '',
      }),
      this.grpcTimeoutMs,
    );
    if (!grpcResp.questionId) {
      throw new NotFoundException(
        'Rust analytics found no eligible adaptive question',
      );
    }

    await this.performanceMetrics.recordMetric({
      endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
      method: 'getNextAdaptiveQuestion',
      provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
      userId,
      responseTimeMs: Date.now() - startTime,
      cacheHit: false,
      success: true,
      timestamp: new Date(),
    });

    return {
      questionId: grpcResp.questionId,
      recommendedDifficulty: grpcResp.recommendedDifficulty,
    };
  }

  // ----------------- Recommendations helpers (gRPC-first) -----------------

  async getRelatedResources(assessmentId: string): Promise<any[]> {
    try {
      const grpcResp = await this.callGrpc(
        this.analyticsServiceGrpc.getRelatedResources({
          resourceId: assessmentId,
          limit: 5,
        }),
      );
      return grpcResp.resources;
    } catch (error) {
      this.logger.error(
        `getRelatedResources gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async generateStudyRecommendations(
    userId: string,
    knowledgeGaps: string[] = [],
  ): Promise<any[]> {
    return this.learningAnalyticsService.generateStudyRecommendations(
      userId,
      knowledgeGaps,
    );
  }

  async generateNextSteps(userId: string): Promise<string[]> {
    return this.learningAnalyticsService.generateNextSteps(userId);
  }

  async getFullRecommendations(
    userId: string,
    assessmentId?: string,
  ): Promise<any> {
    const recs = await this.getAssessmentRecommendations(userId);
    const resources = assessmentId
      ? await this.getRelatedResources(assessmentId)
      : await this.generateStudyRecommendations(
          userId,
          recs.map((r: any) => r.assessmentId || ''),
        );
    const nextSteps = await this.generateNextSteps(userId);

    return {
      userId,
      assessmentId: assessmentId || null,
      recommendedActions: recs.map(
        (r: any) => r.title || r.reason || r.assessmentId,
      ),
      priorityTopics: recs.map((r: any) => r.assessmentId),
      estimatedStudyTime: recs.length * 2,
      resources,
      nextSteps,
    };
  }

  private async findAdaptiveQuestion(
    questionId: string,
    session: AdaptiveQuizSession,
  ): Promise<Question | null> {
    return this.prisma.question.findFirst({
      where: this.getAdaptiveQuestionWhere(questionId, session),
      include: { options: true },
    });
  }

  private getAdaptiveQuestionWhere(
    questionId: string,
    session: AdaptiveQuizSession,
  ): Prisma.QuestionWhereInput {
    const seenQuestions = Array.isArray(session.questions)
      ? session.questions.filter((question): question is Question => !!question)
      : [];
    const seenQuestionIds = seenQuestions
      .map((question) => question.id)
      .filter((id): id is string => Boolean(id) && id !== questionId);

    return {
      id: {
        equals: questionId,
        notIn: seenQuestionIds,
      },
      isActive: true,
      type: { in: [QuestionType.multiple_choice, QuestionType.true_false] },
      AND: [
        {
          OR: [
            { unitId: null, courseId: null },
            {
              unitId: null,
              course: { is: { status: 'published' } },
            },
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
      ...(session.unitId
        ? { unitId: session.unitId }
        : session.courseId
          ? { courseId: session.courseId }
          : {}),
    };
  }

  private async isAdaptiveQuestionVisible(
    questionId: string,
    session: AdaptiveQuizSession,
  ): Promise<boolean> {
    const sessionQuestions = Array.isArray(session.questions)
      ? session.questions
      : [];
    const sessionWithoutQuestion = {
      ...session,
      questions: sessionQuestions.filter(
        (question) => question.id !== questionId,
      ),
    };
    const question = await this.prisma.question.findFirst({
      where: this.getAdaptiveQuestionWhere(questionId, sessionWithoutQuestion),
      select: { id: true },
    });
    return !!question;
  }

  onModuleInit() {
    this.analyticsServiceGrpc =
      this.client.getService<AnalyticsService>('AnalyticsService');
  }

  private async callGrpc<T>(obs: Observable<T>): Promise<T> {
    return firstValueFrom(
      obs.pipe(timeout(this.grpcTimeoutMs), retry(this.grpcRetries)),
    );
  }

  private async callGrpcOnce<T>(obs: Observable<T>): Promise<T> {
    return firstValueFrom(obs.pipe(timeout(this.grpcTimeoutMs)));
  }

  /**
   * Predict performance for a user on a specific skill/assessment
   * Uses gRPC for fast prediction
   */
  async predictAssessmentPerformance(
    userId: string,
    skillId: string,
  ): Promise<{ score: number; confidence?: number }> {
    try {
      const captureTrainingFeatures =
        process.env.ANALYTICS_TRAINING_DATA_CAPTURE?.trim().toLowerCase() ===
        'true';
      const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.PREDICTIONS(
        userId,
        skillId,
      );

      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string' && !captureTrainingFeatures) {
        return JSON.parse(cached);
      }

      // Strictly gRPC
      const startTime = Date.now();
      const response = await this.callGrpc(
        this.analyticsServiceGrpc.predictPerformance({
          userId: userId,
          skillId: skillId,
        }),
      );
      const responseTimeMs = Date.now() - startTime;

      void this.performanceMetrics.recordMetric({
        endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.PREDICTIONS,
        method: 'GET',
        provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
        userId,
        responseTimeMs,
        cacheHit: false,
        success: true,
        timestamp: new Date(),
      });

      const result = { score: response.score };
      if (skillId) {
        const captureStartedAt = Date.now();
        let featureSnapshot = captureTrainingFeatures
          ? selectTrainingFeatureSnapshot({
              features: response.featureValues,
              featureSchemaVersion: response.featureSchemaVersion,
            })
          : undefined;
        if (captureTrainingFeatures && !featureSnapshot) {
          try {
            const featureResponse = await this.callGrpc(
              this.analyticsServiceGrpc.getUserFeatureVector({ userId }),
            );
            if (
              featureResponse.userId.toLowerCase() !== userId.toLowerCase()
            ) {
              throw new Error('Rust returned features for a different learner');
            }
            featureSnapshot = selectTrainingFeatureSnapshot(undefined, {
              features: featureResponse.features,
              featureSchemaVersion: featureResponse.featureSchemaVersion,
            });
          } catch (error) {
            this.logger.warn(
              `Could not capture Linfa v5 features for model training: ${getErrorMessage(error)}`,
            );
          }
        }
        if (captureTrainingFeatures && !featureSnapshot) {
          this.logger.warn(
            `Prediction for ${userId} was recorded without a valid Linfa v5 feature snapshot`,
          );
        }
        if (captureTrainingFeatures) {
          void this.performanceMetrics.recordMetric({
            endpoint:
              ANALYTICS_METRICS_CONFIG.ENDPOINTS.TRAINING_FEATURE_CAPTURE,
            method: 'GET',
            provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
            userId,
            responseTimeMs: Date.now() - captureStartedAt,
            cacheHit: false,
            success: Boolean(featureSnapshot),
            timestamp: new Date(),
          });
        }
        await this.predictionValidator.recordPrediction(
          userId,
          skillId,
          response.score,
          featureSnapshot?.features,
          featureSnapshot?.featureSchemaVersion,
        );
      }
      await this.redisService.set(
        cacheKey,
        JSON.stringify(result),
        this.cacheTtl,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `Failed to predict assessment performance via gRPC: ${getErrorMessage(
          error,
        )}`,
      );
      throw error;
    }
  }

  async recordCompletedAssessmentOutcome(
    userId: string,
    topicId: string,
    scorePercentage: number,
    actualPassed: boolean,
    attemptId: string,
  ): Promise<void> {
    try {
      await this.predictionValidator.recordActualOutcome(
        userId,
        topicId,
        scorePercentage / 100,
        actualPassed,
        attemptId,
      );
    } catch (error) {
      this.logger.warn(
        `Could not record prediction outcome for assessment attempt ${attemptId}: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async getUserAssessmentPredictions(userId: string) {
    const attempts = await this.prisma.quizAttempt.findMany({
      where: {
        userId,
        completedAt: { not: null },
        quiz: { isPublished: true, showResults: true },
      },
      select: {
        quizId: true,
        quiz: {
          select: {
            title: true,
            passingScore: true,
            topicId: true,
            topic: { select: { name: true } },
          },
        },
      },
      orderBy: { completedAt: 'desc' },
      take: 500,
    });

    const attemptsByQuiz = new Map<
      string,
      {
        title: string;
        topicId: string | null;
        topicName: string | null;
        passingScore: number;
      }
    >();

    for (const attempt of attempts) {
      const entry = attemptsByQuiz.get(attempt.quizId) ?? {
        title: attempt.quiz.title,
        topicId: attempt.quiz.topicId,
        topicName: attempt.quiz.topic?.name ?? null,
        passingScore: attempt.quiz.passingScore ?? 70,
      };
      attemptsByQuiz.set(attempt.quizId, entry);
    }

    return Promise.all(
      [...attemptsByQuiz.entries()].map(async ([assessmentId, entry]) => {
        if (!entry.topicId) {
          throw new Error(
            `Cannot predict assessment ${assessmentId}: no topic is linked`,
          );
        }
        const prediction = await this.predictAssessmentPerformance(
          userId,
          entry.topicId,
        );
        const predictedScore = prediction.score * 100;
        const belowPassingScore = predictedScore < entry.passingScore;
        const studyTarget = entry.topicName ?? entry.title;

        return {
          assessmentId,
          assessmentName: entry.title,
          predictedScore,
          recommendation: belowPassingScore
            ? `Review ${studyTarget}; your predicted score is below the ${entry.passingScore}% passing score.`
            : `Your predicted score is above the passing score. Continue practicing ${studyTarget}.`,
          recommendedPreparation: belowPassingScore
            ? [`Review the course materials for ${studyTarget}.`]
            : [],
          difficultyAreas: belowPassingScore ? [studyTarget] : [],
        };
      }),
    );
  }

  async getUserAssessmentPrediction(userId: string, assessmentId: string) {
    const prediction = (await this.getUserAssessmentPredictions(userId)).find(
      (item) => item.assessmentId === assessmentId,
    );
    return prediction ?? null;
  }

  /**
   * Update Bayesian Knowledge Tracing for user's skill assessment
   * Fire-and-forget call to gRPC/Rust
   */
  async updateBktForAssessment(
    userId: string,
    skillId: string,
    isCorrect: boolean,
    eventId?: string,
  ): Promise<void> {
    const stableEventId = eventId?.trim();
    const request = this.analyticsServiceGrpc.updateBkt({
      userId,
      skillId,
      isCorrect,
      eventId: stableEventId ?? '',
    });
    // A timeout can happen after Rust committed the state. Retry only when the
    // caller supplied a stable event ID, which Rust uses to deduplicate BKT updates.
    if (stableEventId) {
      await this.callGrpc(request);
    } else {
      await this.callGrpcOnce(request);
    }
    const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.PREDICTIONS(
      userId,
      skillId,
    );
    await this.redisService.del(cacheKey).catch((error) => {
      this.logger.warn(
        `BKT update succeeded for skill ${skillId}, but its cache could not be invalidated: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
    });
  }

  /**
   * Get assessment recommendations based on user performance
   */
  async getAssessmentRecommendations(userId: string): Promise<
    Array<{
      assessmentId: string;
      title: string;
      recommendedDifficulty: number;
      reason: string;
    }>
  > {
    try {
      const recommendations =
        await this.learningAnalyticsService.getUnifiedRecommendations(
          userId,
          'assessment',
          { limit: 10 },
        );
      return recommendations.map((recommendation) => ({
        assessmentId: recommendation.id,
        title: recommendation.title,
        recommendedDifficulty: recommendation.score ?? 0,
        reason: recommendation.reason,
      }));
    } catch (error) {
      this.logger.error(
        `Failed to get assessment recommendations via gRPC: ${getErrorMessage(
          error,
        )}`,
      );
      throw error;
    }
  }

  /**
   * Get comprehensive assessment analytics for a user
   */
  async getAssessmentAnalytics(
    userId: string,
  ): Promise<Record<string, unknown>> {
    try {
      await this.assertNoHiddenResults(userId);
      const cacheKey = `${ANALYTICS_CACHE_CONFIG.ASSESSMENT.PERFORMANCE(userId)}:assessment-summary:v2`;

      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      // Strictly gRPC - we proxy the detailed analytics and pick performance metrics
      const startTime = Date.now();
      const grpcResp = await this.callGrpc(
        this.analyticsServiceGrpc.getDetailedLearningAnalytics({
          userId,
        }),
      );
      const responseTimeMs = Date.now() - startTime;

      void this.performanceMetrics.recordMetric({
        endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
        method: 'GET',
        provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
        userId,
        responseTimeMs,
        cacheHit: false,
        success: true,
        timestamp: new Date(),
      });

      const metrics = grpcResp.performanceMetrics;
      if (!metrics) {
        throw new Error(
          'Rust analytics omitted assessment performance metrics',
        );
      }
      const analytics = {
        userId,
        averageScore: metrics.averageAssessmentScore,
        passRate: metrics.passRate,
        weaknessAreas: metrics.weaknessAreas,
        strengthAreas: metrics.strengthAreas,
      };

      await this.redisService.set(
        cacheKey,
        JSON.stringify(analytics),
        this.cacheTtl,
      );
      return analytics;
    } catch (error) {
      this.logger.error(
        `Failed to get assessment analytics via gRPC: ${getErrorMessage(
          error,
        )}`,
      );
      throw error;
    }
  }

  /**
   * Get high-risk/struggling topic recommendations from Rust analytics
   */
  async getFocusRecommendations(
    userId: string,
    limit: number = 5,
  ): Promise<
    Array<{
      topic: string;
      cardCount: number;
      passRate: number;
    }>
  > {
    try {
      const cacheKey = `focus_recommendations:v2:${userId}:${limit}`;
      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      const response = await this.callGrpc(
        this.analyticsServiceGrpc.getFocusRecommendations({
          userId: userId,
          limit,
        }),
      );

      const recommendations = response.areas.map((a) => {
        const cardCount = Number(a.cardCount);
        if (!Number.isSafeInteger(cardCount) || cardCount < 0) {
          throw new Error(`Invalid card count for focus topic "${a.topic}"`);
        }

        return {
          topic: a.topic,
          cardCount,
          passRate: a.passRate,
        };
      });

      await this.redisService.set(
        cacheKey,
        JSON.stringify(recommendations),
        600, // 10 minutes cache
      );

      return recommendations;
    } catch (error) {
      this.logger.error(
        `Failed to get focus recommendations via gRPC: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Get due flashcards/reviews for spaced repetition via Rust analytics gRPC
   */
  async getDueCards(userId: string) {
    try {
      const grpcResp = await this.callGrpc(
        this.analyticsServiceGrpc.getDueCards({ userId }),
      );
      return grpcResp.cards;
    } catch (error) {
      this.logger.error(
        `Failed to get due cards via gRPC: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  // ==================== ASSESSMENT DOMAIN METHODS ====================

  /**
   * Predict performance for a user on a specific assessment
   */
  async predictPerformance(
    userId: string,
    assessmentId?: string,
  ): Promise<any> {
    try {
      const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.PREDICTIONS(
        userId,
        assessmentId,
      );
      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      // Strictly gRPC
      const startTime = Date.now();
      const grpcResp = await this.callGrpc(
        this.analyticsServiceGrpc.predictPerformance({
          userId: userId,
          skillId: assessmentId || '',
        }),
      );
      const responseTimeMs = Date.now() - startTime;

      void this.performanceMetrics.recordMetric({
        endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.PREDICTIONS,
        method: 'GET',
        provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
        userId,
        responseTimeMs,
        cacheHit: false,
        success: true,
        timestamp: new Date(),
      });

      const result = { score: grpcResp.score };
      await this.redisService.set(
        cacheKey,
        JSON.stringify(result),
        this.cacheTtl,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `Error in predictPerformance via gRPC: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Get performance analytics for a user
   */
  async getPerformanceAnalytics(userId: string): Promise<{
    userId: string;
    totalAssessments: number;
    averageScore: number;
    performanceBySkill: Record<string, number>;
    strengthAreas: string[];
    weaknessAreas: string[];
  }> {
    try {
      await this.assertNoHiddenResults(userId);
      const cacheKey = `${ANALYTICS_CACHE_CONFIG.ASSESSMENT.PERFORMANCE(userId)}:v2`;
      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      const startTime = Date.now();
      const response = await this.requestAssessmentPerformanceAnalytics(userId);
      const responseTimeMs = Date.now() - startTime;
      const analytics = {
        userId,
        totalAssessments: response.totalAttempts,
        averageScore: response.averageScore,
        performanceBySkill: Object.fromEntries(
          response.categoryBreakdown.map(({ category, score }) => [
            category,
            score,
          ]),
        ),
        strengthAreas: response.strengths,
        weaknessAreas: response.weaknesses,
      };

      void this.performanceMetrics.recordMetric({
        endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
        method: 'GET',
        provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
        userId,
        responseTimeMs,
        cacheHit: false,
        success: true,
        timestamp: new Date(),
      });
      await this.redisService.set(
        cacheKey,
        JSON.stringify(analytics),
        this.cacheTtl,
      );
      return analytics;
    } catch (error) {
      this.logger.error(
        `Error in getPerformanceAnalytics: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Predict with Bayesian Knowledge Tracing model
   */
  async predictWithBKT(
    userId: string,
    skillId: string,
    previousAttempts?: number,
  ): Promise<any> {
    try {
      const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.BKT(
        `${userId}:${skillId}`,
      );
      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      try {
        const startTime = Date.now();
        const grpcResp = await this.callGrpc(
          this.analyticsServiceGrpc.predictBkt({
            userId,
            skillId,
            featureVector: [],
          }),
        );
        const responseTimeMs = Date.now() - startTime;

        void this.performanceMetrics.recordMetric({
          endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.PREDICTIONS,
          method: 'GET',
          provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
          userId,
          responseTimeMs,
          cacheHit: false,
          success: true,
          timestamp: new Date(),
        });

        const result = {
          skillId,
          probabilityKnown: grpcResp.pKnown,
          probabilityNextCorrect: grpcResp.pNextCorrect,
          attempts: previousAttempts,
        };

        await this.redisService.set(
          cacheKey,
          JSON.stringify(result),
          this.cacheTtl,
        );
        return result;
      } catch (grpcErr) {
        this.logger.warn(
          `gRPC predictWithBKT failed: ${getErrorMessage(grpcErr)}`,
        );
        throw grpcErr;
      }
    } catch (error) {
      this.logger.error(`Error in predictWithBKT: ${getErrorMessage(error)}`);
      throw error;
    }
  }

  /**
   * Predict performance using Burnout model
   */
  async predictWithBurnModel(userId: string): Promise<any> {
    try {
      const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.BURN(userId);
      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      // Strictly gRPC
      try {
        const startTime = Date.now();
        const grpcResp = await this.callGrpc(
          this.analyticsServiceGrpc.predictBurnModel({
            userId: userId,
            features: [],
          }),
        );
        const responseTimeMs = Date.now() - startTime;

        void this.performanceMetrics.recordMetric({
          endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.PREDICTIONS,
          method: 'GET',
          provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
          userId,
          responseTimeMs,
          cacheHit: false,
          success: true,
          timestamp: new Date(),
        });

        const data = grpcResp;
        await this.redisService.set(
          cacheKey,
          JSON.stringify(data),
          this.cacheTtl,
        );
        return data;
      } catch (grpcErr) {
        this.logger.warn(
          `gRPC predictWithBurnModel failed: ${getErrorMessage(grpcErr)}`,
        );
        throw grpcErr;
      }
    } catch (error) {
      this.logger.error(
        `Error in predictWithBurnModel: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /** Generates assessment analytics through the Rust analytics service. */
  async generateAnalytics(
    userId: string,
    assessmentId?: string,
  ): Promise<PerformanceAnalyticsDto> {
    await this.assertNoHiddenResults(userId, assessmentId);
    const response = await this.requestAssessmentPerformanceAnalytics(
      userId,
      assessmentId,
    );
    return this.mapAssessmentPerformanceAnalytics(response);
  }

  async identifyStrengths(userId: string): Promise<string[]> {
    const analytics = await this.getPerformanceAnalytics(userId);
    return analytics.strengthAreas;
  }

  async identifyWeaknesses(userId: string): Promise<string[]> {
    const analytics = await this.getPerformanceAnalytics(userId);
    return analytics.weaknessAreas;
  }

  async analyzeDifficulty(
    userId: string,
    question: Pick<Question, 'id'>,
  ): Promise<{
    difficultyScore: number;
    suggestion: string;
    sampleSize: number;
  }> {
    return this.callGrpc(
      this.analyticsServiceGrpc.analyzeQuestionDifficulty({
        userId,
        questionId: question.id,
      }),
    );
  }

  /**
   * Backwards-compatible wrapper used by education callers to fetch
   * a user performance profile from Rust analytics.
   */
  async getUserPerformanceProfile(
    userId: string,
  ): Promise<UserPerformanceProfileDto> {
    try {
      await this.assertNoHiddenResults(userId);
      const [learningAnalytics, assessmentAnalytics, userAbility] =
        await Promise.all([
          this.callGrpc(
            this.analyticsServiceGrpc.getDetailedLearningAnalytics({
              userId,
            }),
          ),
          this.requestAssessmentPerformanceAnalytics(userId),
          this.callGrpc(this.analyticsServiceGrpc.getUserAbility({ userId })),
        ]);
      const { courseStats, pathStats } = learningAnalytics;
      const performanceMetrics = learningAnalytics.performanceMetrics;
      if (!courseStats || !pathStats || !performanceMetrics) {
        throw new Error(
          'Rust analytics omitted required course, path, or performance statistics',
        );
      }
      const categoryValues = Object.values(QuestionCategory);
      const knowledgeGaps = assessmentAnalytics.weaknesses.map((category) => {
        const normalized = category.toLowerCase().replaceAll(' ', '_');
        const questionCategory = categoryValues.find(
          (value) => value === normalized,
        );
        if (!questionCategory) {
          throw new Error(
            `Rust analytics returned unsupported question category: ${category}`,
          );
        }
        return questionCategory;
      });
      return {
        userId,
        recentPerformance: {
          correct: assessmentAnalytics.correctAnswers,
          total: assessmentAnalytics.questionsAttempted,
          averageTime: assessmentAnalytics.timePerQuestion,
        },
        knowledgeGaps,
        totalCourses: courseStats.totalCourses,
        completedCourses: courseStats.completedCourses,
        totalLearningPaths: pathStats.totalLearningPaths,
        completedLearningPaths: pathStats.completedLearningPaths,
        categoryAbilities: Object.fromEntries(
          assessmentAnalytics.categoryBreakdown.map(({ category, score }) => [
            category,
            score,
          ]),
        ),
        overallAbility: userAbility.estimatedAbility,
        overallScore: assessmentAnalytics.averageScore,
        performanceMetrics: {
          averageAssessmentScore: performanceMetrics.averageAssessmentScore,
          passRate: performanceMetrics.passRate,
          improvementRate: performanceMetrics.improvementRate,
        },
        strengths: assessmentAnalytics.strengths,
        weaknesses: assessmentAnalytics.weaknesses,
        skill_prob_by_skill: userAbility.pKnownBySkill,
      };
    } catch (error) {
      this.logger.warn(
        `getUserPerformanceProfile gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Fetch a user's quiz/assessment attempt history from Rust analytics.
   */
  async getQuizAttemptHistory(
    userId: string,
    options?: { limit?: number; offset?: number },
  ): Promise<any[]> {
    try {
      // Strictly gRPC
      const resp = await this.callGrpc(
        this.analyticsServiceGrpc.getQuizAttemptHistory({
          userId,
          limit: options?.limit ?? 0,
          offset: options?.offset ?? 0,
          enforceResultsVisibility: true,
        }),
      );
      return resp.attempts.map((attempt) => {
        if (attempt.resultsAvailable) {
          return { ...attempt, resultsAvailable: true };
        }

        return {
          quizId: attempt.quizId,
          date: attempt.date,
          resultsAvailable: false,
        };
      });
    } catch (error) {
      this.logger.warn(
        `getQuizAttemptHistory gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async getExamPaperAnalytics(userId: string) {
    try {
      const response: GetExamPaperAnalyticsResponse =
        await this.callGrpcWithTimeout(
          this.analyticsServiceGrpc.getExamPaperAnalytics({ userId }),
          this.grpcTimeoutMs,
        );
      return response.papers.map((paper) => ({
        paperId: paper.paperId,
        title: paper.title,
        paperType: paper.paperType,
        examYear: paper.examYear,
        attemptCount: paper.attemptCount,
        latestPercentage: paper.latestPercentage ?? null,
        bestPercentage: paper.bestPercentage ?? null,
        latestAttemptAt: paper.latestAttemptAt
          ? new Date(paper.latestAttemptAt)
          : null,
      }));
    } catch (error) {
      this.logger.warn(
        `getExamPaperAnalytics gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async getTopicQuizProgress(userId: string, topicId: string) {
    try {
      const response = await this.callGrpcWithTimeout(
        this.analyticsServiceGrpc.getTopicQuizProgress({ userId, topicId }),
        this.grpcTimeoutMs,
      );
      return {
        totalAttempts: response.totalAttempts,
        resultsAvailable: response.resultsAvailable,
        latestScore: response.latestScore ?? null,
        bestScore: response.bestScore ?? null,
        averageScore: response.averageScore ?? null,
        ...(response.isPassed !== undefined
          ? { isPassed: response.isPassed }
          : {}),
        lastAttemptedAt: response.lastAttemptedAt
          ? new Date(response.lastAttemptedAt)
          : null,
      };
    } catch (error) {
      this.logger.warn(
        `getTopicQuizProgress gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async selectPersonalizedUnitQuizQuestions(
    userId: string,
    topicQuestions: Array<{ topicId: string; questionIds: string[] }>,
    unitQuestionIds: string[],
  ): Promise<{
    questionIds: string[];
    weakestTopicId: string;
    riskLevel: 'HIGH' | 'MEDIUM' | 'LOW';
  }> {
    try {
      const response = await this.callGrpcWithTimeout(
        this.analyticsServiceGrpc.selectPersonalizedUnitQuizQuestions({
          userId,
          topicQuestions,
          unitQuestionIds,
        }),
        this.grpcTimeoutMs,
      );
      const riskLevel = response.riskLevel;
      if (
        !response.weakestTopicId ||
        (riskLevel !== 'HIGH' && riskLevel !== 'MEDIUM' && riskLevel !== 'LOW')
      ) {
        throw new Error(
          'Rust analytics returned an invalid personalized quiz selection',
        );
      }
      return {
        questionIds: response.questionIds,
        weakestTopicId: response.weakestTopicId,
        riskLevel,
      };
    } catch (error) {
      this.logger.warn(
        `selectPersonalizedUnitQuizQuestions gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Get topic mastery levels (p_known) for a user
   */
  async getMastery(userId: string): Promise<Record<string, number>> {
    try {
      const cacheKey = `${ANALYTICS_CACHE_CONFIG.ASSESSMENT.PERFORMANCE(
        `${userId}:mastery`,
      )}:v2`;
      const cached =
        await this.redisService.get<Record<string, number>>(cacheKey);
      if (cached !== null) {
        return cached;
      }

      // Strictly gRPC
      const startTime = Date.now();
      const grpcResp = await this.callGrpc(
        this.analyticsServiceGrpc.getUserAbility({ userId: userId }),
      );
      const responseTimeMs = Date.now() - startTime;

      void this.performanceMetrics.recordMetric({
        endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
        method: 'GET',
        provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
        userId,
        responseTimeMs,
        cacheHit: false,
        success: true,
        timestamp: new Date(),
      });

      const mastery = grpcResp.pKnownBySkill;

      await this.redisService.set(cacheKey, mastery, this.cacheTtl);
      return mastery;
    } catch (error) {
      this.logger.error(
        `Failed to get mastery via gRPC: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  async getTopicMastery(userId: string): Promise<
    Array<{
      topicId: string;
      topicName: string;
      courseId: string | null;
      courseName: string | null;
      unitId: string | null;
      unitName: string | null;
      pKnown: number;
      evidenceCount: number;
      evidenceSufficiency: 'no_evidence' | 'not_calibrated';
      lastStateUpdatedAt: Date;
      freshness: 'current' | 'stale' | 'unknown';
      dataQuality: 'complete' | 'partial';
    }>
  > {
    const states = await this.prisma.userSkillState.findMany({
      where: { userId },
      include: {
        skill: {
          select: {
            id: true,
            name: true,
            unitId: true,
            unit: {
              select: {
                id: true,
                name: true,
                title: true,
                courseId: true,
                course: { select: { id: true, title: true, name: true } },
              },
            },
          },
        },
      },
      orderBy: [{ pKnown: 'asc' }, { lastUpdated: 'desc' }],
    });

    const now = Date.now();
    const validStates: typeof states = [];
    let invalidStateCount = 0;
    for (const state of states) {
      const valid =
        Number.isFinite(state.pKnown) &&
        state.pKnown >= 0 &&
        state.pKnown <= 1 &&
        Number.isInteger(state.attempts) &&
        state.attempts >= 0 &&
        state.lastUpdated instanceof Date &&
        Number.isFinite(state.lastUpdated.getTime()) &&
        state.lastUpdated.getTime() <= now &&
        Boolean(state.skill) &&
        typeof state.skill.name === 'string';
      if (!valid) {
        invalidStateCount += 1;
        continue;
      }
      validStates.push(state);
    }

    if (invalidStateCount > 0) {
      this.logger.warn('Skipped invalid BKT state records', {
        invalidStateCount,
      });
    }

    if (states.length > 0 && validStates.length === 0) {
      throw new ServiceUnavailableException(
        'Mastery estimates are unavailable because no usable state records were found.',
      );
    }

    return validStates.map((state) => {
      const evidenceCount = state.attempts;
      const hasEvidence = evidenceCount > 0;
      const ageMs = Date.now() - state.lastUpdated.getTime();
      return {
        topicId: state.skillId,
        topicName: state.skill.name,
        courseId: state.skill.unit?.courseId ?? null,
        courseName:
          state.skill.unit?.course.title ??
          state.skill.unit?.course.name ??
          null,
        unitId: state.skill.unitId ?? null,
        unitName: state.skill.unit?.title ?? state.skill.unit?.name ?? null,
        pKnown: state.pKnown,
        evidenceCount,
        evidenceSufficiency: hasEvidence ? 'not_calibrated' : 'no_evidence',
        lastStateUpdatedAt: state.lastUpdated,
        freshness: ageMs > MASTERY_STALE_AFTER_MS ? 'stale' : 'current',
        dataQuality: invalidStateCount > 0 ? 'partial' : 'complete',
      };
    });
  }

  /**
   * Get spaced repetition (flashcard) statistics for a user.
   * Proxies to Rust SpacedRepetitionAnalytics.get_user_stats()
   */
  async getSpacedRepetitionStats(userId: string): Promise<{
    totalCards: number;
    dueToday: number;
    masteredCards: number;
    learningCards: number;
    relearningCards: number;
    avgEaseFactor: number;
    avgIntervalDays: number;
    recentPassRate: number;
  }> {
    try {
      const cacheKey = ANALYTICS_CACHE_CONFIG.ASSESSMENT.PERFORMANCE(
        `${userId}:spaced_rep`,
      );
      const cached = await this.redisService.get<string>(cacheKey);
      if (typeof cached === 'string') {
        return JSON.parse(cached);
      }

      // Strictly gRPC
      const startTime = Date.now();
      const grpcResp = await this.callGrpc(
        this.analyticsServiceGrpc.getSpacedRepetitionStats({ userId: userId }),
      );
      const responseTimeMs = Date.now() - startTime;

      void this.performanceMetrics.recordMetric({
        endpoint: ANALYTICS_METRICS_CONFIG.ENDPOINTS.ASSESSMENT,
        method: 'GET',
        provider: ANALYTICS_METRICS_CONFIG.PROVIDERS.GRPC,
        userId,
        responseTimeMs,
        cacheHit: false,
        success: true,
        timestamp: new Date(),
      });

      if (!grpcResp.stats) {
        throw new Error('Rust analytics omitted spaced repetition statistics');
      }
      const stats = grpcResp.stats;

      await this.redisService.set(
        cacheKey,
        JSON.stringify(stats),
        this.cacheTtl,
      );
      return stats;
    } catch (error) {
      this.logger.warn(
        `getSpacedRepetitionStats gRPC failure: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  // ==================== CONSOLIDATED RECOMMENDATIONS METHODS ====================

  private async requestAssessmentPerformanceAnalytics(
    userId: string,
    assessmentId?: string,
  ) {
    return this.callGrpc(
      this.analyticsServiceGrpc.getAssessmentPerformanceAnalytics({
        userId,
        quizId: assessmentId ?? '',
      }),
    );
  }

  private mapAssessmentPerformanceAnalytics(
    response: AssessmentPerformanceAnalyticsResponse,
  ): PerformanceAnalyticsDto {
    return {
      userId: response.userId,
      quizId: response.quizId || undefined,
      overallScore: response.overallScore,
      averageScore: response.averageScore,
      totalAttempts: response.totalAttempts,
      recentScores: response.recentScores,
      questionsAttempted: response.questionsAttempted,
      correctAnswers: response.correctAnswers,
      timeTaken: normalizeGrpcNumber(response.timeTaken, 'timeTaken'),
      timeSpent: normalizeGrpcNumber(response.timeSpent, 'timeSpent'),
      timePerQuestion: normalizeGrpcNumber(
        response.timePerQuestion,
        'timePerQuestion',
      ),
      averageTimePerQuestion: normalizeGrpcNumber(
        response.averageTimePerQuestion,
        'averageTimePerQuestion',
      ),
      weakAreas: response.weaknesses,
      progressTrend: response.progressTrend,
      difficultyBreakdown: Object.fromEntries(
        response.difficultyBreakdown.map(({ difficulty, correctAnswers }) => [
          difficulty,
          correctAnswers,
        ]),
      ),
      categoryBreakdown: response.categoryBreakdown.map((category) => ({
        category: category.category,
        correct: category.correct,
        total: category.total,
        percentage: category.score,
        score: category.score,
        questionsAnswered: category.questionsAnswered,
        averageTime: normalizeGrpcNumber(
          category.averageTime,
          'category.averageTime',
        ),
        strengths: category.isStrength ? [category.category] : [],
        weaknesses: category.isWeakness ? [category.category] : [],
      })),
      learningTrends: response.learningTrends,
      strengths: response.strengths,
      weaknesses: response.weaknesses,
    };
  }

  private async generatePerformanceAnalytics(
    userId: string,
    assessmentId?: string,
  ): Promise<PerformanceAnalyticsDto> {
    const response = await this.requestAssessmentPerformanceAnalytics(
      userId,
      assessmentId,
    );
    return this.mapAssessmentPerformanceAnalytics(response);
  }

  /**
   * Get performance analytics for a user (merged from assessment-recommendations.service.ts)
   */
  async getPerformanceAnalyticsForAssessment(
    userId: string,
    assessmentId?: string,
  ): Promise<PerformanceAnalyticsDto> {
    await this.assertNoHiddenResults(userId, assessmentId);
    const cacheKey = this.getPerformanceAnalyticsCacheKey(userId, assessmentId);
    const cachedAnalytics =
      await this.redisService.get<PerformanceAnalyticsDto>(cacheKey);
    if (cachedAnalytics !== null) {
      this.logger.log(`Retrieved cached analytics for user ${userId}`);
      return cachedAnalytics;
    }

    const analytics = await this.generatePerformanceAnalytics(
      userId,
      assessmentId,
    );
    await this.redisService.set(cacheKey, analytics, 12 * 60 * 60);

    return analytics;
  }

  private getPerformanceAnalyticsCacheKey(
    userId: string,
    assessmentId?: string,
  ): string {
    return `${ANALYTICS_CACHE_CONFIG.ASSESSMENT.PREDICTIONS(
      userId,
      assessmentId,
    )}:v5`;
  }

  async invalidatePerformanceAnalyticsCache(
    userId: string,
    assessmentId?: string,
  ): Promise<void> {
    const cacheKeys = new Set([
      this.getPerformanceAnalyticsCacheKey(userId),
      ...(assessmentId
        ? [this.getPerformanceAnalyticsCacheKey(userId, assessmentId)]
        : []),
    ]);

    await Promise.all(
      [...cacheKeys].map(async (cacheKey) => {
        try {
          await this.redisService.del(cacheKey);
        } catch (error) {
          this.logger.warn(
            `Assessment data changed for user ${userId}, but analytics cache ${cacheKey} could not be invalidated: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }),
    );
  }

  async getQuizHistory(userId: string) {
    const response = await this.callGrpc(
      this.analyticsServiceGrpc.getQuizAttemptHistory({
        userId,
        limit: 0,
        offset: 0,
        enforceResultsVisibility: true,
      }),
    );

    return {
      attempts: response.attempts.map((attempt) =>
        !attempt.resultsAvailable
          ? {
              id: attempt.attemptId,
              quizId: attempt.quizId,
              quizTitle: attempt.quizTitle,
              timeSpent: Math.round(attempt.timeTakenSeconds / 60),
              completedAt: attempt.date,
              unitId: attempt.unitId || undefined,
              unitTitle: attempt.unitTitle || undefined,
              topicId: attempt.topicId || undefined,
              topicTitle: attempt.topicTitle || undefined,
              courseId: attempt.courseId || undefined,
              courseTitle: attempt.courseTitle || undefined,
              isPastPaper: attempt.isPastPaper,
              paperTitle: attempt.paperTitle || undefined,
              examYear: attempt.paperYear || undefined,
              learningPathTitle: attempt.learningPathTitle || undefined,
              resultsAvailable: false,
            }
          : {
              id: attempt.attemptId,
              quizId: attempt.quizId,
              quizTitle: attempt.quizTitle,
              score: attempt.score,
              totalQuestions: attempt.totalQuestions,
              correctAnswers: attempt.correctAnswers,
              timeSpent: Math.round(attempt.timeTakenSeconds / 60),
              completedAt: attempt.date,
              unitId: attempt.unitId || undefined,
              unitTitle: attempt.unitTitle || undefined,
              topicId: attempt.topicId || undefined,
              topicTitle: attempt.topicTitle || undefined,
              courseId: attempt.courseId || undefined,
              courseTitle: attempt.courseTitle || undefined,
              isPastPaper: attempt.isPastPaper,
              paperTitle: attempt.paperTitle || undefined,
              examYear: attempt.paperYear || undefined,
              learningPathTitle: attempt.learningPathTitle || undefined,
              resultsAvailable: true,
            },
      ),
      stats: {
        totalAttempts: response.totalAttempts,
        averageScore: response.visibleAttemptCount
          ? response.averageScore
          : null,
        bestScore: response.visibleAttemptCount ? response.bestScore : null,
        totalTimeSpent: Math.round(response.totalTimeSpentSeconds / 60),
        recentImprovement: response.visibleAttemptCount > 1
          ? response.recentImprovement
          : null,
      },
    };
  }

  // ==================== CONSOLIDATED LEARNING ANALYTICS METHODS ====================

  /**
   * Get user learning analytics including quiz attempts, unit completions, and activities
   * (merged from consolidated-analytics.service.ts)
   */
  async getUserLearningAnalytics(userId: string): Promise<any> {
    const cacheKey = `user-learning:v2:${userId}`;
    const cached = await this.redisService.get<any>(cacheKey);
    if (cached) {
      this.logger.log(`Retrieved cached user learning analytics for ${userId}`);
      return typeof cached === 'string' ? JSON.parse(cached) : cached;
    }

    const analytics = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        quizAttempts: {
          select: {
            score: true,
            completedAt: true,
            quiz: {
              select: {
                title: true,
                description: true,
                showResults: true,
              },
            },
          },
        },
        // unitCompletions: {
        //   select: {
        //     score: true,
        //     completedAt: true,
        //     unit: {
        //       select: {
        //         title: true,
        //       },
        //     },
        //   },
        // },
        userActivities: {
          select: {
            type: true,
            description: true,
            createdAt: true,
          },
        },
      },
    });

    const safeAnalytics = analytics
      ? {
          ...analytics,
          quizAttempts: analytics.quizAttempts.map(({ quiz, ...attempt }) =>
            quiz.showResults
              ? {
                  ...attempt,
                  quiz: {
                    title: quiz.title,
                    description: quiz.description,
                  },
                  resultsAvailable: true,
                }
              : {
                  completedAt: attempt.completedAt,
                  quiz: {
                    title: quiz.title,
                    description: quiz.description,
                  },
                  resultsAvailable: false,
                },
          ),
        }
      : null;

    await this.redisService.set(
      cacheKey,
      JSON.stringify(safeAnalytics),
      this.cacheTtl,
    );
    return safeAnalytics;
  }

  /**
   * Get consolidated analytics across all users/assessments
   * (merged from consolidated-analytics.service.ts)
   */
  async getConsolidatedAnalytics(): Promise<any> {
    const cacheKey = 'consolidated-analytics:all:v2';
    try {
      const cached = await this.redisService.get<any>(cacheKey);
      if (cached) {
        return typeof cached === 'string' ? JSON.parse(cached) : cached;
      }

      const analytics = await this.callGrpc(
        this.analyticsServiceGrpc.getSystemAnalytics({}),
      );
      const result = {
        coursesCompleted: analytics.completedCourses,
        averageScore: Math.round(analytics.averageAssessmentScore),
        totalStudyHours: Math.round(analytics.totalStudyTimeMinutes / 60),
        overview: {
          totalUsers: analytics.totalUsers,
          activeUsers: analytics.activeLearners,
          completionRate: Math.round(analytics.averageCompletionRate),
        },
      };

      await this.redisService.set(cacheKey, result, this.cacheTtl);
      return result;
    } catch (error) {
      this.logger.error(
        `Failed to get consolidated analytics from Rust: ${getErrorMessage(error)}`,
      );
      throw error;
    }
  }

  /**
   * Get assessment-level analytics by assessment ID
   * (merged from consolidated-analytics.service.ts - note: this overlaps with existing getAssessmentAnalytics)
   */
  /**
   * Canonical assessment-level analytics implementation.
   */
  async getAssessmentAnalyticsById(assessmentId: string): Promise<any> {
    const cacheKey = `assessment:${assessmentId}`;
    const cached = await this.redisService.get<any>(cacheKey);
    if (cached) {
      this.logger.log(
        `Retrieved cached assessment analytics for ${assessmentId}`,
      );
      return typeof cached === 'string' ? JSON.parse(cached) : cached;
    }

    const analytics = await this.prisma.quiz.findUnique({
      where: { id: assessmentId },
      select: {
        title: true,
        description: true,
        attempts: {
          select: {
            score: true,
            completedAt: true,
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                username: true,
              },
            },
          },
        },
        questionCount: true,
        passingScore: true,
      },
    });

    await this.redisService.set(
      cacheKey,
      JSON.stringify(analytics),
      this.cacheTtl,
    );
    return analytics;
  }
}
