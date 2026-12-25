import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserActivityType } from '@prisma/client';
import type { QuizAttempt } from '@prisma/client';
import { PrismaService } from '#infrastructure/prisma/prisma.service';
import { RedisService } from '#infrastructure/redis/redis.service';
import { QuizAnswerDto } from '#common/dto/assessment.dto';
import { MaxAttemptsExceededException } from '#common/exceptions/quiz.exception';
import { QuizUtils } from '#common/utils/quiz.utils';
import { writeApplicationOutboxEvent } from '#infrastructure/outbox/application-outbox-event';
import {
  AssessmentRecommendationService,
  type QuizPerformanceRecommendations,
} from './assessment-recommendation.service';
import { QuizService } from './quiz.service';
import { TopicQuizService } from './topic-quiz.service';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import { MAX_QUESTION_EXPOSURES } from './question-quality.constants';
import {
  canonicalizeQuizAnswers,
  isAttemptPastDeadline,
  parseAttemptQuestionSnapshot,
  parseQuestionVersionOptions,
  parseStoredQuizAnswers,
  type AttemptQuestionSnapshot,
  type QuizAttemptStartResult,
  type QuizSubmissionResult,
  type StoredQuizAnswer,
} from './quiz-attempt.helpers';

@Injectable()
export class QuizAttemptService {
  private readonly logger = new Logger(QuizAttemptService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly recommendationService: AssessmentRecommendationService,
    private readonly quizService: QuizService,
    private readonly topicQuizService: TopicQuizService,
  ) {}

  private async recordQuestionExposure(
    transaction: Prisma.TransactionClient,
    questionId: string,
    isCorrect: boolean,
  ): Promise<void> {
    await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM questions WHERE id = ${questionId} FOR UPDATE
    `;
    const question = await transaction.question.findUnique({
      where: { id: questionId },
      select: { usageCount: true, successRate: true },
    });
    if (!question) throw new NotFoundException('Quiz question not found');
    if (question.usageCount >= MAX_QUESTION_EXPOSURES) {
      throw new ConflictException(
        `Question ${questionId} has reached its exposure limit`,
      );
    }
    const successRate =
      (question.successRate * question.usageCount + (isCorrect ? 1 : 0)) /
      (question.usageCount + 1);
    await transaction.question.update({
      where: { id: questionId },
      data: {
        usageCount: { increment: 1 },
        successRate,
        difficultyIndex: 1 - successRate,
      },
    });
  }

  async startQuizAttempt(
    userId: string,
    quizOrUnitId: string,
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

    const attemptInclude = {
      quiz: {
        select: {
          id: true,
          unitId: true,
          timeLimit: true,
          showResults: true,
          topicPracticeForId: true,
        },
      },
      questionSnapshot: { select: { snapshot: true } },
    };
    const existingAttempt = await this.prisma.quizAttempt.findUnique({
      where: { id: attemptId },
      include: attemptInclude,
    });
    if (existingAttempt) {
      return this.toQuizAttemptStart(
        existingAttempt,
        existingAttempt.quiz,
        userId,
        quizOrUnitId,
      );
    }

    const quizInclude = {
      questions: {
        where: {
          question: this.quizService.getPublicQuestionWhere(),
          questionVersion: { is: { status: 'published' } },
        },
        orderBy: { order: 'asc' as const },
        select: {
          questionId: true,
          order: true,
          points: true,
          isRequired: true,
          questionVersionId: true,
          questionVersion: {
            select: {
              id: true,
              text: true,
              type: true,
              points: true,
              explanation: true,
              optionsSnapshot: true,
            },
          },
          question: {
            select: {
              id: true,
              topicIds: true,
              sourceType: true,
              sourceLabel: true,
              sourceMaterialId: true,
              sourcePage: true,
              originalQuestionNumber: true,
            },
          },
        },
      },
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
    };
    const now = new Date();
    let quiz = await this.prisma.quiz.findFirst({
      where: {
        id: quizOrUnitId,
        topicPracticeForId: null,
        OR: [
          { isPublished: true },
          { autoGeneratedQuizzes: { some: { userId } } },
        ],
        AND: [
          { OR: [{ examPaper: null }, { examPaper: { is: { status: 'published' } } }] },
        ],
      },
      include: quizInclude,
    });
    if (!quiz) {
      quiz = await this.prisma.quiz.findFirst({
        where: {
          unitId: quizOrUnitId,
          topicId: null,
          topicPracticeForId: null,
          examPaper: { is: null },
          isPublished: true,
          AND: [
            { OR: [{ availableFrom: null }, { availableFrom: { lte: now } }] },
            { OR: [{ availableUntil: null }, { availableUntil: { gt: now } }] },
            { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ],
        },
        orderBy: { updatedAt: 'desc' },
        include: quizInclude,
      });
    }

    if (!quiz) {
      const unit = await this.prisma.unit.findUnique({
        where: { id: quizOrUnitId },
        select: { id: true },
      });
      if (unit) {
        const publishedUnitQuiz = await this.prisma.quiz.findFirst({
          where: {
            unitId: unit.id,
            topicId: null,
            topicPracticeForId: null,
            examPaper: { is: null },
            isPublished: true,
          },
          select: { id: true },
        });
        const assignedUnitQuiz = publishedUnitQuiz
          ? null
          : await this.prisma.quiz.findFirst({
              where: {
                unitId: unit.id,
                topicId: null,
                topicPracticeForId: null,
                examPaper: { is: null },
                isPublished: false,
                autoGeneratedQuizzes: { some: { userId } },
              },
              orderBy: { updatedAt: 'desc' },
              select: { id: true },
            });
        if (publishedUnitQuiz) {
          quiz = await this.prisma.quiz.findUnique({
            where: { id: publishedUnitQuiz.id },
            include: quizInclude,
          });
        } else if (assignedUnitQuiz) {
          quiz = await this.prisma.quiz.findUnique({
            where: { id: assignedUnitQuiz.id },
            include: quizInclude,
          });
        } else {
          const generatedQuiz =
            await this.topicQuizService.generatePersonalizedUnitQuiz(
              unit.id,
              userId,
            );
          quiz = await this.prisma.quiz.findUnique({
            where: { id: generatedQuiz.id },
            include: quizInclude,
          });
        }
      }
    }

    if (!quiz || !this.quizService.isQuizParentPublished(quiz)) {
      throw new NotFoundException('No published quiz is available');
    }
    if (
      (quiz.availableFrom && quiz.availableFrom > now) ||
      (quiz.availableUntil && quiz.availableUntil <= now) ||
      (quiz.expiresAt && quiz.expiresAt <= now)
    ) {
      throw new ConflictException(
        'This quiz is outside its availability window',
      );
    }
    if (quiz.questions.length === 0) {
      throw new NotFoundException(
        'The published quiz has no available questions',
      );
    }

    try {
      const attempt = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM quizzes WHERE id = ${quiz.id} FOR UPDATE
        `;
        const racedAttempt = await tx.quizAttempt.findUnique({
          where: { id: attemptId },
          include: attemptInclude,
        });
        if (racedAttempt) {
          return this.toQuizAttemptStart(
            racedAttempt,
            racedAttempt.quiz,
            userId,
            quizOrUnitId,
          );
        }

        const lockedQuiz = await tx.quiz.findUnique({
          where: { id: quiz.id },
          include: quizInclude,
        });
        const startedAt = new Date();
        const assignedToUser =
          lockedQuiz && !lockedQuiz.isPublished
            ? await tx.autoGeneratedQuiz.findFirst({
                where: { quizId: lockedQuiz.id, userId },
                select: { id: true },
              })
            : null;
        if (
          !lockedQuiz ||
          (!lockedQuiz.isPublished && !assignedToUser) ||
          !this.quizService.isQuizParentPublished(lockedQuiz) ||
          !this.quizService.isQuizAvailable(lockedQuiz, startedAt)
        ) {
          throw new ConflictException(
            'The quiz is no longer available to start',
          );
        }
        const questionsById = new Map(
          lockedQuiz.questions.map((quizQuestion) => [
            quizQuestion.questionId,
            quizQuestion,
          ]),
        );
        const questionIds = lockedQuiz.questions.map(
          ({ questionId }) => questionId,
        );
        if (questionIds.length === 0) {
          throw new ConflictException(
            'The quiz no longer has available questions',
          );
        }
        if (lockedQuiz.shuffleQuestions) {
          for (let index = questionIds.length - 1; index > 0; index--) {
            const swapIndex = Math.floor(Math.random() * (index + 1));
            [questionIds[index], questionIds[swapIndex]] = [
              questionIds[swapIndex],
              questionIds[index],
            ];
          }
        }
        const initialAnswers: StoredQuizAnswer[] = questionIds.map(
          (questionId) => ({ questionId, selectedOption: null }),
        );
        const existingAttempts = await tx.quizAttempt.count({
          where: { userId, quizId: lockedQuiz.id },
        });
        if (
          lockedQuiz.maxAttempts !== null &&
          existingAttempts >= lockedQuiz.maxAttempts
        ) {
          throw new MaxAttemptsExceededException(lockedQuiz.id);
        }

        const createdAttempt = await tx.quizAttempt.create({
          data: {
            id: attemptId,
            userId,
            quizId: lockedQuiz.id,
            startedAt,
            answers: initialAnswers as Prisma.InputJsonValue,
          },
        });
        const questionSnapshot: AttemptQuestionSnapshot = {
          version: 1,
          quizId: lockedQuiz.id,
          passingScore: lockedQuiz.passingScore,
          questions: questionIds.map((questionId, order) => {
            const quizQuestion = questionsById.get(questionId);
            if (!quizQuestion) {
              throw new ConflictException(
                'The quiz question set changed while the attempt was starting',
              );
            }
            const version = quizQuestion.questionVersion;
            if (!version || quizQuestion.questionVersionId !== version.id) {
              throw new ConflictException(
                `Quiz question ${questionId} has no locked published version`,
              );
            }
            return {
              questionId,
              order,
              points: quizQuestion.points,
              isRequired: quizQuestion.isRequired,
              questionVersionId: version.id,
              question: {
                id: questionId,
                text: version.text,
                type: version.type,
                points: version.points,
                topicIds: quizQuestion.question.topicIds,
                explanation: version.explanation,
                sourceType: quizQuestion.question.sourceType,
                sourceLabel: quizQuestion.question.sourceLabel,
                sourceMaterialId: quizQuestion.question.sourceMaterialId,
                sourcePage: quizQuestion.question.sourcePage,
                originalQuestionNumber:
                  quizQuestion.question.originalQuestionNumber,
                options: parseQuestionVersionOptions(
                  version.id,
                  version.optionsSnapshot,
                ),
              },
            };
          }),
        };
        await tx.quizAttemptQuestionSnapshot.create({
          data: {
            attemptId: createdAttempt.id,
            snapshot: questionSnapshot,
          },
        });
        return this.toQuizAttemptStart(
          {
            ...createdAttempt,
            questionSnapshot: { snapshot: questionSnapshot },
          },
          lockedQuiz,
          userId,
          quizOrUnitId,
        );
      });
      return attempt;
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        const committedAttempt = await this.prisma.quizAttempt.findUnique({
          where: { id: attemptId },
          include: attemptInclude,
        });
        if (committedAttempt) {
          return this.toQuizAttemptStart(
            committedAttempt,
            committedAttempt.quiz,
            userId,
            quizOrUnitId,
          );
        }
      }
      throw error;
    }
  }

  private toQuizAttemptStart(
    attempt: Pick<
      QuizAttempt,
      'id' | 'userId' | 'startedAt' | 'completedAt' | 'answers'
    > & { questionSnapshot?: { snapshot: Prisma.JsonValue } | null },
    quiz: {
      id: string;
      unitId: string | null;
      timeLimit: number | null;
      showResults: boolean;
      topicPracticeForId?: string | null;
    },
    userId: string,
    quizOrUnitId: string,
  ): QuizAttemptStartResult {
    if (
      attempt.userId !== userId ||
      quiz.topicPracticeForId != null ||
      (quiz.id !== quizOrUnitId && quiz.unitId !== quizOrUnitId)
    ) {
      throw new ConflictException(
        'This quiz attempt ID is already associated with another submission',
      );
    }

    const answers = parseStoredQuizAnswers(attempt.answers);
    const snapshot = attempt.questionSnapshot
      ? parseAttemptQuestionSnapshot(attempt.questionSnapshot.snapshot)
      : undefined;
    if (snapshot && snapshot.quizId !== quiz.id) {
      throw new ConflictException(
        'Stored quiz question snapshot does not match this quiz attempt',
      );
    }
    const expiresAt =
      quiz.timeLimit === null
        ? null
        : new Date(attempt.startedAt.getTime() + quiz.timeLimit * 60_000);
    return {
      attemptId: attempt.id,
      startedAt: attempt.startedAt,
      completedAt: attempt.completedAt,
      questionIds: answers.map(({ questionId }) => questionId),
      ...(snapshot
        ? {
            questions: snapshot.questions
              .sort((left, right) => left.order - right.order)
              .map(({ question }) => ({
                id: question.id,
                text: question.text,
                type: question.type,
                points: question.points,
                topicIds: question.topicIds,
                options: question.options.map(({ id, text, order }) => ({
                  id,
                  text,
                  order,
                })),
              })),
          }
        : {}),
      answers,
      timeLimit: quiz.timeLimit,
      expiresAt,
      showResults: quiz.showResults,
    };
  }

  async saveQuizAttemptAnswer(
    userId: string,
    attemptId: string,
    questionId: string,
    selectedOption: string | string[] | null,
  ): Promise<{ saved: true }> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM quiz_attempts WHERE id = ${attemptId} FOR UPDATE
      `;
      const attempt = await tx.quizAttempt.findUnique({
        where: { id: attemptId },
        include: {
          quiz: { select: { timeLimit: true } },
          questionSnapshot: { select: { snapshot: true } },
        },
      });
      if (!attempt) {
        throw new NotFoundException(`Quiz attempt ${attemptId} not found`);
      }
      if (attempt.userId !== userId) {
        throw new ConflictException(
          'This quiz attempt belongs to another user',
        );
      }
      if (attempt.completedAt) {
        throw new ConflictException(
          'This quiz attempt has already been submitted',
        );
      }
      if (isAttemptPastDeadline(attempt.startedAt, attempt.quiz.timeLimit)) {
        throw new ConflictException('The quiz time limit has expired');
      }

      const answers = parseStoredQuizAnswers(attempt.answers);
      const answerToUpdate = answers.find(
        (answer) => answer.questionId === questionId,
      );
      if (!answerToUpdate) {
        throw new BadRequestException(
          'The question is not part of this quiz attempt',
        );
      }
      const selectedOptionIds =
        selectedOption === null
          ? []
          : Array.isArray(selectedOption)
            ? selectedOption
            : [selectedOption];
      if (
        selectedOptionIds.some((id) => typeof id !== 'string' || !id) ||
        new Set(selectedOptionIds).size !== selectedOptionIds.length
      ) {
        throw new BadRequestException('The selected options are invalid');
      }

      const snapshot = attempt.questionSnapshot
        ? parseAttemptQuestionSnapshot(attempt.questionSnapshot.snapshot)
        : undefined;
      const versionOptions = snapshot?.questions.find(
        ({ questionId: snapshotQuestionId }) =>
          snapshotQuestionId === questionId,
      )?.question.options;
      const options =
        selectedOptionIds.length === 0
          ? []
          : versionOptions
            ? versionOptions.filter(({ id }) =>
                selectedOptionIds.includes(id),
              )
            : Array.isArray(selectedOption)
              ? await tx.option.findMany({
                  where: {
                    id: { in: selectedOptionIds },
                    questionId,
                  },
                  select: { id: true },
                })
              : await tx.option
                  .findFirst({
                    where: {
                      id: selectedOptionIds[0],
                      questionId,
                    },
                    select: { id: true },
                  })
                  .then((option) => (option ? [option] : []));
      if (options.length !== selectedOptionIds.length) {
        throw new BadRequestException(
          'A selected option is not part of this question',
        );
      }

      answerToUpdate.selectedOption =
        selectedOptionIds.length === 0
          ? null
          : Array.isArray(selectedOption)
            ? selectedOption
            : selectedOptionIds[0];
      await tx.quizAttempt.update({
        where: { id: attemptId },
        data: { answers: answers as Prisma.InputJsonValue },
      });
      return { saved: true };
    });
  }

  @ApiOperation({ summary: 'Get quiz results for a user' })
  @ApiResponse({
    status: 200,
    description: 'Quiz results retrieved successfully',
  })
  async getUserQuizResults(
    userId: string,
    unitId: string,
  ): Promise<{
    totalQuizzes: number;
    completedQuizzes: number;
    averageScore: number | null;
    attempts: Array<
      | (Omit<QuizAttempt, 'feedback' | 'responses'> & {
          resultsAvailable: true;
        })
      | {
          id: string;
          quizId: string;
          startedAt: Date;
          completedAt: Date | null;
          timeTaken: number | null;
          createdAt: Date;
          resultsAvailable: false;
        }
    >;
  }> {
    const cacheKey = `quiz:results:v3:${userId}:${unitId}`;
    const cachedResults = await this.redisService.get(cacheKey);
    if (cachedResults) {
      try {
        return JSON.parse(cachedResults);
      } catch {
        this.logger.warn(`Corrupt cache for quiz results: ${cacheKey}`);
        await this.redisService.del(cacheKey);
      }
    }

    const attempts = await this.prisma.quizAttempt.findMany({
      where: {
        userId,
        quiz: {
          unitId,
          topicPracticeForId: null,
          examPaper: { is: null },
        },
      },
      orderBy: { completedAt: 'desc' },
      include: { quiz: { select: { showResults: true } } },
    });
    const visibleAttempts = attempts.filter(
      (attempt) => attempt.quiz.showResults && attempt.completedAt,
    );

    const results = {
      totalQuizzes: attempts.length,
      completedQuizzes: attempts.filter((a) => a.completedAt).length,
      averageScore: visibleAttempts.length
        ? visibleAttempts.reduce(
            (sum, attempt) => sum + attempt.percentage,
            0,
          ) / visibleAttempts.length
        : null,
      attempts: attempts.map(({ quiz, ...attempt }) =>
        quiz.showResults
          ? { ...attempt, resultsAvailable: true as const }
          : {
              id: attempt.id,
              quizId: attempt.quizId,
              startedAt: attempt.startedAt,
              completedAt: attempt.completedAt,
              timeTaken: attempt.timeTaken,
              createdAt: attempt.createdAt,
              resultsAvailable: false as const,
            },
      ),
    };

    await this.redisService.set(cacheKey, JSON.stringify(results), 3600);
    return results;
  }

  @ApiOperation({ summary: 'Submit a quiz' })
  @ApiResponse({ status: 200, description: 'Quiz submitted successfully' })
  async submitQuiz(
    userId: string,
    unitId: string,
    attemptId: string,
    answers: QuizAnswerDto[],
  ): Promise<QuizSubmissionResult> {
    if (
      typeof attemptId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        attemptId,
      )
    ) {
      throw new BadRequestException('A valid quiz attempt ID is required');
    }
    if (!Array.isArray(answers)) {
      throw new BadRequestException('Quiz answers must be an array');
    }
    if (
      answers.some(
        (answer) =>
          !answer ||
          typeof answer.questionId !== 'string' ||
          !answer.questionId ||
          !('selectedOption' in answer) ||
          answer.selectedOption === undefined,
      )
    ) {
      throw new BadRequestException('Quiz answers contain an invalid response');
    }

    const existingAttempt = await this.prisma.quizAttempt.findUnique({
      where: { id: attemptId },
      include: {
        responses: { select: { questionId: true, isCorrect: true } },
        questionSnapshot: { select: { snapshot: true } },
        quiz: {
          select: {
            id: true,
            topicId: true,
            unitId: true,
            showResults: true,
            timeLimit: true,
            unit: { select: { courseId: true } },
          },
        },
      },
    });
    let startedAttempt: NonNullable<typeof existingAttempt> | null = null;
    let storedAnswers: StoredQuizAnswer[] | null = null;
    let attemptSnapshot: AttemptQuestionSnapshot | undefined;
    if (existingAttempt) {
      if (
        existingAttempt.userId !== userId ||
        (existingAttempt.quiz.id !== unitId &&
          existingAttempt.quiz.unitId !== unitId)
      ) {
        throw new ConflictException(
          'This quiz attempt ID is already associated with another submission',
        );
      }

      storedAnswers = parseStoredQuizAnswers(existingAttempt.answers);
      if (existingAttempt.completedAt) {
        const submittedQuestionIds = answers.map((answer) => answer.questionId);
        const expectedQuestionIds = storedAnswers.map(
          ({ questionId }) => questionId,
        );
        if (
          new Set(submittedQuestionIds).size !== submittedQuestionIds.length ||
          submittedQuestionIds.some(
            (questionId) => !expectedQuestionIds.includes(questionId),
          )
        ) {
          throw new BadRequestException(
            'A quiz submission contains duplicate or unknown question answers',
          );
        }
        const answersByQuestionId = new Map(
          answers.map((answer) => [answer.questionId, answer]),
        );
        const normalizedAnswers = expectedQuestionIds.map(
          (questionId) =>
            answersByQuestionId.get(questionId) ?? {
              questionId,
              selectedOption: null,
            },
        );
        return this.replayQuizSubmission(
          existingAttempt,
          existingAttempt.quiz,
          userId,
          canonicalizeQuizAnswers(normalizedAnswers),
        );
      }

      startedAttempt = existingAttempt;
      attemptSnapshot = existingAttempt.questionSnapshot
        ? parseAttemptQuestionSnapshot(
            existingAttempt.questionSnapshot.snapshot,
          )
        : undefined;
      if (
        attemptSnapshot &&
        attemptSnapshot.quizId !== existingAttempt.quiz.id
      ) {
        throw new ConflictException(
          'Stored quiz question snapshot does not match this quiz attempt',
        );
      }
    }

    if (!startedAttempt || !storedAnswers) {
      throw new ConflictException(
        'Start a quiz attempt before submitting answers',
      );
    }

    const quizInclude = {
      questions: {
        where: { question: this.quizService.getPublicQuestionWhere() },
        include: {
          question: {
            include: { options: true },
          },
        },
      },
      unit: {
        select: {
          courseId: true,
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
    };
    const quizWhere: Prisma.QuizWhereInput = startedAttempt
      ? { id: startedAttempt.quiz.id }
      : {
          id: unitId,
          OR: [
            { isPublished: true },
            { autoGeneratedQuizzes: { some: { userId } } },
          ],
        };
    let quiz = await this.prisma.quiz.findFirst({
      where: quizWhere,
      include: quizInclude,
    });
    if (!quiz && !startedAttempt) {
      quiz = await this.prisma.quiz.findFirst({
        where: { unitId, topicId: null, isPublished: true },
        include: quizInclude,
      });
    }

    if (!quiz) {
      this.logger.warn(
        `No published quiz found for unit ${unitId} — submission rejected`,
      );
      throw new NotFoundException(
        `No published quiz found for unit ${unitId}. Please use the generate endpoint first.`,
      );
    }

    const activeQuiz = quiz;
    if (
      !startedAttempt &&
      !this.quizService.isQuizParentPublished(activeQuiz)
    ) {
      throw new NotFoundException(
        `No published quiz found for unit ${unitId}. Please use the generate endpoint first.`,
      );
    }
    if (!attemptSnapshot && activeQuiz.questions.length === 0) {
      throw new NotFoundException(
        `Published quiz ${activeQuiz.id} has no currently available questions.`,
      );
    }

    const submittedQuestionIds = answers.map((answer) => answer.questionId);
    const questionsForAttempt =
      attemptSnapshot?.questions ?? activeQuiz.questions;
    const expectedQuestionIds = questionsForAttempt.map(
      (quizQuestion) => quizQuestion.questionId,
    );
    const startedQuestionIds = storedAnswers.map(
      ({ questionId }) => questionId,
    );
    if (
      !attemptSnapshot &&
      (expectedQuestionIds.length !== startedQuestionIds.length ||
        expectedQuestionIds.some(
          (questionId) => !startedQuestionIds.includes(questionId),
        ))
    ) {
      throw new ConflictException(
        'The quiz content no longer matches this attempt',
      );
    }
    if (
      new Set(submittedQuestionIds).size !== submittedQuestionIds.length ||
      submittedQuestionIds.some(
        (questionId) => !expectedQuestionIds.includes(questionId),
      )
    ) {
      throw new BadRequestException(
        'A quiz submission contains duplicate or unknown question answers',
      );
    }

    const answersByQuestionId = new Map(
      answers.map((answer) => [answer.questionId, answer]),
    );
    const normalizedAnswers = expectedQuestionIds.map(
      (questionId) =>
        answersByQuestionId.get(questionId) ?? {
          questionId,
          selectedOption: null,
        },
    );
    const requestedAnswersKey = canonicalizeQuizAnswers(normalizedAnswers);
    if (canonicalizeQuizAnswers(storedAnswers) !== requestedAnswersKey) {
      throw new ConflictException(
        'Submitted answers do not match the saved attempt answers',
      );
    }

    const bktUpdates: Array<{ skillId: string; isCorrect: boolean }> = [];
    const reviewAnswersByTopic = new Map<
      string,
      Array<{ questionId: string; isCorrect: boolean }>
    >();

    let result: { attempt: QuizAttempt; alreadyCompleted?: boolean };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM quiz_attempts WHERE id = ${attemptId} FOR UPDATE
        `;
        const prelimAttempt = await tx.quizAttempt.findUnique({
          where: { id: attemptId },
        });
        if (
          !prelimAttempt ||
          prelimAttempt.userId !== userId ||
          prelimAttempt.quizId !== activeQuiz.id
        ) {
          throw new ConflictException(
            'This quiz attempt is not available for submission',
          );
        }
        if (prelimAttempt.completedAt) {
          return { attempt: prelimAttempt, alreadyCompleted: true };
        }
        if (
          canonicalizeQuizAnswers(prelimAttempt.answers) !== requestedAnswersKey
        ) {
          throw new ConflictException(
            'Submitted answers do not match the saved attempt answers',
          );
        }

        let correctAnswers = 0;
        const totalQuestions = questionsForAttempt.length;
        let totalPoints = 0;
        let earnedPoints = 0;

        for (const answer of [...normalizedAnswers].sort((left, right) =>
          left.questionId.localeCompare(right.questionId),
        )) {
          const quizQuestion = questionsForAttempt.find(
            (q) => q.questionId === answer.questionId,
          );
          const question = quizQuestion?.question;
          if (!question) {
            this.logger.warn(
              `Question ${answer.questionId} not found for quiz ${activeQuiz.id}`,
            );
            continue;
          }

          const gradingResult = QuizUtils.gradeAnswer(
            question,
            answer.selectedOption,
          );
          await this.recordQuestionExposure(
            tx,
            answer.questionId,
            gradingResult.isCorrect,
          );
          const questionPoints = Math.max(1, quizQuestion.points);
          const partialCredit =
            gradingResult.partialCredit === undefined
              ? undefined
              : question.points > 0
                ? (gradingResult.partialCredit / question.points) *
                  questionPoints
                : 0;
          const responseScore = Math.min(
            questionPoints,
            Math.max(
              0,
              gradingResult.isCorrect ? questionPoints : (partialCredit ?? 0),
            ),
          );
          totalPoints += questionPoints;
          earnedPoints += responseScore;
          await tx.userResponse.create({
            data: {
              userId,
              questionId: answer.questionId,
              attemptId: prelimAttempt.id,
              answer: answer.selectedOption ?? Prisma.JsonNull,
              isCorrect: gradingResult.isCorrect,
              score: responseScore,
              createdAt: new Date(),
            },
          });
          if (gradingResult.isCorrect) {
            correctAnswers++;
          }

          const topicIds = activeQuiz.topicId
            ? question.topicIds.includes(activeQuiz.topicId)
              ? [activeQuiz.topicId]
              : []
            : question.topicIds;
          for (const topicId of topicIds) {
            const topicAnswers = reviewAnswersByTopic.get(topicId) ?? [];
            topicAnswers.push({
              questionId: question.id,
              isCorrect: gradingResult.isCorrect,
            });
            reviewAnswersByTopic.set(topicId, topicAnswers);
          }

          // Collect BKT update data — will be dispatched after transaction commits
          const skillId =
            (question as any).topicId ||
            (question as any).topic_ids?.[0] ||
            (question as any).topicIds?.[0] ||
            activeQuiz.topicId;
          if (skillId) {
            bktUpdates.push({ skillId, isCorrect: gradingResult.isCorrect });
          }
        }

        const scorePercentage = QuizUtils.calculatePointsPercentage(
          earnedPoints,
          totalPoints,
        );
        const passingScore = attemptSnapshot
          ? (attemptSnapshot.passingScore ?? 70)
          : (activeQuiz.passingScore ?? 70);
        const isPassed = scorePercentage >= passingScore;

        const attempt = await tx.quizAttempt.update({
          where: { id: prelimAttempt.id },
          data: {
            answers: JSON.parse(requestedAnswersKey) as Prisma.InputJsonValue,
            score: scorePercentage,
            maxScore: totalPoints,
            percentage: scorePercentage,
            isPassed,
            correctAnswers,
            totalQuestions,
            timeTaken: Math.min(
              Math.max(
                0,
                Math.floor(
                  (Date.now() - prelimAttempt.startedAt.getTime()) / 1000,
                ),
              ),
              activeQuiz.timeLimit === null
                ? 2_147_483_647
                : activeQuiz.timeLimit * 60,
            ),
            completedAt: new Date(),
          },
        });

        const completedAt = attempt.completedAt ?? new Date();
        await tx.userActivity.create({
          data: {
            userId,
            sourceKey: `quiz-attempt:${prelimAttempt.id}`,
            type: UserActivityType.QUIZ_ATTEMPT,
            description: `Completed quiz: ${activeQuiz.title}`,
            details: {
              quizAttemptId: prelimAttempt.id,
              quizId: activeQuiz.id,
              unitId: activeQuiz.unitId,
              score: scorePercentage,
              passed: isPassed,
              totalQuestions,
              correctAnswers,
            },
            createdAt: completedAt,
          },
        });

        if (isPassed && activeQuiz.unitId) {
          // REMOVE THIS LINE: await tx.unitProgress.upsert({...});
        }

        const autoQuizUpdate = await tx.autoGeneratedQuiz.updateMany({
          where: {
            userId,
            quizId: activeQuiz.id,
            completedAt: null,
          },
          data: { completedAt: new Date() },
        });

        const reviewAnswersByQuestion = new Map(
          [...reviewAnswersByTopic.values()]
            .flat()
            .map((answer) => [answer.questionId, answer]),
        );
        await writeApplicationOutboxEvent(tx, {
          eventType: 'quiz.submitted',
          aggregateId: prelimAttempt.id,
          dedupeKey: `quiz-submitted:${prelimAttempt.id}`,
          payload: {
            userId,
            quizId: activeQuiz.id,
            attemptId: prelimAttempt.id,
            topicId: activeQuiz.topicId,
            score: scorePercentage,
            isPassed,
            passingScore,
            bktUpdates: bktUpdates.map(({ skillId, isCorrect }) => ({
              skillId,
              isCorrect,
            })),
            reviewAnswers: [...reviewAnswersByQuestion.values()].map(
              ({ questionId, isCorrect }) => ({ questionId, isCorrect }),
            ),
          },
        });

        if (autoQuizUpdate.count === 1) {
          await writeApplicationOutboxEvent(tx, {
            eventType: 'auto-quiz.completed',
            aggregateId: prelimAttempt.id,
            dedupeKey: `auto-quiz-completed:${prelimAttempt.id}`,
            payload: {
              userId,
              quizId: activeQuiz.id,
              score: scorePercentage,
              maxScore: totalPoints,
              timestamp: new Date().toISOString(),
            },
          });
        }

        return { attempt, alreadyCompleted: false };
      });
    } catch (error) {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        const committedAttempt = await this.prisma.quizAttempt.findUnique({
          where: { id: attemptId },
          include: {
            responses: {
              select: { questionId: true, isCorrect: true },
            },
          },
        });
        if (committedAttempt) {
          return this.replayQuizSubmission(
            committedAttempt,
            activeQuiz,
            userId,
            requestedAnswersKey,
          );
        }
      }
      throw error;
    }

    if (result.alreadyCompleted) {
      const completedAttempt = await this.prisma.quizAttempt.findUnique({
        where: { id: attemptId },
        include: {
          responses: { select: { questionId: true, isCorrect: true } },
        },
      });
      if (!completedAttempt) {
        throw new NotFoundException(`Quiz attempt ${attemptId} not found`);
      }
      return this.replayQuizSubmission(
        completedAttempt,
        activeQuiz,
        userId,
        requestedAnswersKey,
      );
    }

    await Promise.all([
      this.redisService.del(`quiz:${activeQuiz.id}`),
      this.redisService.del(
        `quiz:results:v2:${userId}:${activeQuiz.unitId ?? ''}`,
      ),
    ]).catch((error) => {
      this.logger.warn(
        `Quiz ${activeQuiz.id} was submitted, but its cache could not be invalidated: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
    });
    this.logger.log(
      `Submitted quiz ${activeQuiz.id} for user ${userId} with score ${result.attempt.score}`,
    );

    let completedAttempt = result.attempt;
    let recommendations: QuizPerformanceRecommendations | undefined;
    try {
      recommendations = await this.recommendationService.recommendForAnswers(
        userId,
        {
          topicId: activeQuiz.topicId,
          unitId: activeQuiz.unitId,
          courseId: activeQuiz.unit?.courseId,
        },
        [...reviewAnswersByTopic.values()].flat(),
        attemptId,
      );

      const feedback = JSON.parse(
        JSON.stringify(recommendations),
      ) as Prisma.InputJsonValue;
      completedAttempt = await this.prisma.quizAttempt.update({
        where: { id: attemptId },
        data: { feedback },
      });
    } catch (error) {
      this.logger.error(
        `Quiz attempt ${attemptId} was persisted, but recommendations could not be generated: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    if (!activeQuiz.showResults) {
      return {
        id: completedAttempt.id,
        completedAt: completedAttempt.completedAt,
        resultsAvailable: false,
      };
    }

    return {
      ...completedAttempt,
      ...(recommendations ? { recommendations } : {}),
      recommendationsAvailable: recommendations !== undefined,
      resultsAvailable: true,
    };
  }

  private async replayQuizSubmission(
    attempt: QuizAttempt & {
      responses: Array<{ questionId: string; isCorrect: boolean }>;
      questionSnapshot?: { snapshot: Prisma.JsonValue } | null;
      quiz?: {
        id: string;
        topicId: string | null;
        unitId: string | null;
        showResults: boolean;
        unit?: { courseId: string } | null;
      };
    },
    quiz: {
      id: string;
      topicId: string | null;
      unitId: string | null;
      showResults: boolean;
      unit?: { courseId: string } | null;
    },
    userId: string,
    requestedAnswersKey: string,
  ): Promise<QuizSubmissionResult> {
    if (
      attempt.userId !== userId ||
      attempt.quizId !== quiz.id ||
      canonicalizeQuizAnswers(attempt.answers) !== requestedAnswersKey
    ) {
      throw new ConflictException(
        'This quiz attempt ID is already associated with another submission',
      );
    }

    if (!quiz.showResults) {
      return {
        id: attempt.id,
        completedAt: attempt.completedAt,
        resultsAvailable: false,
      };
    }

    const {
      responses,
      quiz: _quiz,
      questionSnapshot: _questionSnapshot,
      ...attemptResult
    } = attempt;
    void _quiz;
    void _questionSnapshot;
    const storedRecommendations = attempt.feedback;
    let recommendations: QuizPerformanceRecommendations | undefined;
    if (
      storedRecommendations &&
      typeof storedRecommendations === 'object' &&
      !Array.isArray(storedRecommendations)
    ) {
      recommendations = JSON.parse(
        JSON.stringify(storedRecommendations),
      ) as QuizPerformanceRecommendations;
    } else {
      try {
        recommendations = await this.recommendationService.recommendForAnswers(
          userId,
          {
            topicId: quiz.topicId,
            unitId: quiz.unitId,
            courseId: quiz.unit?.courseId,
          },
          responses.map(({ questionId, isCorrect }) => ({
            questionId,
            isCorrect,
          })),
          attempt.id,
        );
        const feedback = JSON.parse(
          JSON.stringify(recommendations),
        ) as Prisma.InputJsonValue;
        await this.prisma.quizAttempt.update({
          where: { id: attempt.id },
          data: { feedback },
        });
      } catch (error) {
        this.logger.error(
          `Quiz attempt ${attempt.id} was persisted, but recommendations could not be generated: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    return {
      ...attemptResult,
      ...(recommendations ? { recommendations } : {}),
      recommendationsAvailable: recommendations !== undefined,
      resultsAvailable: true,
    };
  }
}
