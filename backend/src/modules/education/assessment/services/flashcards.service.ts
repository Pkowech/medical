import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../../../infrastructure/redis/redis.service';
import { SM2AlgorithmService } from './sm2-algorithm.service';
import { CreateFlashcardDto } from '#common/dto';
import {
  Flashcard,
  UserFlashcardProgress,
  QuestionDifficulty,
  UserActivityType,
  Prisma,
} from '@prisma/client';
import { QuestionNotFoundException } from '../../../../common/exceptions/not-found.exception';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import {
  createEmptyCard,
  fsrs,
  Rating,
  State,
  type Card as FsrsCard,
} from 'ts-fsrs';
import { dueAtLocalTime, isValidTimeZone } from './review-timezone.utils';

const DEFAULT_REVIEW_TIME_ZONE = 'Africa/Nairobi';

type ReviewSettings = {
  algorithm: 'sm2' | 'fsrs';
  timeZone: string;
};

function readJsonObject(value: Prisma.JsonValue | null): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function readReviewSettings(preferences: Prisma.JsonValue | null): ReviewSettings {
  const settings = readJsonObject(readJsonObject(preferences).spacedRepetition as Prisma.JsonValue | null);
  if (
    settings.algorithm !== undefined &&
    settings.algorithm !== 'sm2' &&
    settings.algorithm !== 'fsrs'
  ) {
    throw new ConflictException('Stored flashcard scheduling algorithm is invalid');
  }
  if (
    settings.timeZone !== undefined &&
    (typeof settings.timeZone !== 'string' ||
      !isValidTimeZone(settings.timeZone))
  ) {
    throw new ConflictException('Stored flashcard time zone is invalid');
  }
  const algorithm = settings.algorithm === 'fsrs' ? 'fsrs' : 'sm2';
  const timeZone =
    typeof settings.timeZone === 'string'
      ? settings.timeZone
      : DEFAULT_REVIEW_TIME_ZONE;
  return { algorithm, timeZone };
}

function deserializeFsrsCard(
  state: Prisma.JsonValue,
  fallback: UserFlashcardProgress,
  now: Date,
): FsrsCard {
  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    const card = createEmptyCard(now);
    card.reps = fallback.repetitions;
    card.stability = Math.max(0.1, fallback.interval);
    card.difficulty = 5;
    card.state =
      fallback.repetitions > 0 ? State.Review : State.New;
    if (fallback.lastReview) card.last_review = fallback.lastReview;
    return card;
  }
  const value = state as Record<string, Prisma.JsonValue>;
  const date = (item: Prisma.JsonValue | undefined, field: string) => {
    if (typeof item !== 'string' || Number.isNaN(new Date(item).getTime())) {
      throw new ConflictException(
        `Stored FSRS scheduling state has an invalid ${field}`,
      );
    }
    return new Date(item);
  };
  if (
    typeof value.stability !== 'number' ||
    typeof value.difficulty !== 'number' ||
    typeof value.elapsed_days !== 'number' ||
    typeof value.scheduled_days !== 'number' ||
    typeof value.learning_steps !== 'number' ||
    typeof value.reps !== 'number' ||
    typeof value.lapses !== 'number' ||
    typeof value.state !== 'number'
  ) {
    throw new ConflictException('Stored FSRS scheduling state is invalid');
  }
  return {
    stability: value.stability,
    difficulty: value.difficulty,
    elapsed_days: value.elapsed_days,
    scheduled_days: value.scheduled_days,
    learning_steps: value.learning_steps,
    reps: value.reps,
    lapses: value.lapses,
    state: value.state,
    due: date(value.due, 'due date'),
    ...(value.last_review === undefined
      ? {}
      : { last_review: date(value.last_review, 'last review date') }),
  };
}

@Injectable()
@ApiTags('flashcards')
export class FlashcardsService {
  private readonly logger = new Logger(FlashcardsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly sm2Algorithm: SM2AlgorithmService,
  ) {}

  async startReviewSession(
    userId: string,
    input: { mode?: string; courseId?: string; unitId?: string; topicId?: string },
  ) {
    return this.prisma.flashcardReviewSession.create({
      data: {
        userId,
        mode: input.mode ?? 'due',
        courseId: input.courseId,
        unitId: input.unitId,
        topicId: input.topicId,
      },
    });
  }

  async completeReviewSession(
    userId: string,
    sessionId: string,
    input: { cardsShown?: number; cardsReviewed?: number },
  ) {
    if (
      (input.cardsShown !== undefined &&
        (!Number.isInteger(input.cardsShown) || input.cardsShown < 0)) ||
      (input.cardsReviewed !== undefined &&
        (!Number.isInteger(input.cardsReviewed) || input.cardsReviewed < 0))
    ) {
      throw new BadRequestException(
        'Review session card counts must be non-negative integers',
      );
    }
    const session = await this.prisma.flashcardReviewSession.findFirst({
      where: { id: sessionId, userId },
    });
    if (!session) throw new NotFoundException('Flashcard review session not found');
    if (session.status === 'completed') return session;
    const cardsShown = input.cardsShown ?? session.cardsShown;
    const cardsReviewed = input.cardsReviewed ?? session.cardsReviewed;
    if (cardsReviewed > cardsShown) {
      throw new BadRequestException(
        'Reviewed card count cannot exceed the number of cards shown',
      );
    }
    const completed = await this.prisma.flashcardReviewSession.updateMany({
      where: { id: session.id, userId, status: 'active' },
      data: {
        status: 'completed',
        completedAt: new Date(),
        cardsShown,
        cardsReviewed,
      },
    });
    if (completed.count !== 1) {
      const current = await this.prisma.flashcardReviewSession.findFirst({
        where: { id: session.id, userId },
      });
      if (current?.status === 'completed') return current;
      throw new ConflictException('Review session changed before completion');
    }
    return this.prisma.flashcardReviewSession.findUniqueOrThrow({
      where: { id: session.id },
    });
  }

  async getReviewSettings(userId: string): Promise<ReviewSettings> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return readReviewSettings(user.preferences);
  }

  async updateReviewSettings(
    userId: string,
    input: Partial<ReviewSettings>,
  ): Promise<ReviewSettings> {
    if (
      input.timeZone !== undefined &&
      !isValidTimeZone(input.timeZone)
    ) {
      throw new BadRequestException('A valid IANA time zone is required');
    }
    if (
      input.algorithm !== undefined &&
      !['sm2', 'fsrs'].includes(input.algorithm)
    ) {
      throw new BadRequestException('Algorithm must be "sm2" or "fsrs"');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });
    if (!user) throw new NotFoundException('User not found');
    const preferences = readJsonObject(user.preferences);
    const current = readJsonObject(
      preferences.spacedRepetition as Prisma.JsonValue | null,
    );
    const spacedRepetition: Prisma.InputJsonObject = {
      ...current,
      ...(input.algorithm ? { algorithm: input.algorithm } : {}),
      ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
    };
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        preferences: {
          ...preferences,
          spacedRepetition,
        } as Prisma.InputJsonValue,
      },
    });
    return this.getReviewSettings(userId);
  }

  @ApiOperation({ summary: 'Create a new flashcard' })
  @ApiResponse({
    status: 201,
    description: 'Flashcard created successfully',
    type: Object,
  })
  async createFlashcard(
    userId: string,
    dto: CreateFlashcardDto,
  ): Promise<Flashcard> {
    // Find or create the base Flashcard (content only)
    let flashcard: Flashcard | null;
    if (dto.questionId) {
      const question = await this.prisma.question.findUnique({
        where: { id: dto.questionId },
      });
      if (!question) {
        throw new QuestionNotFoundException(dto.questionId);
      }
      flashcard = await this.prisma.flashcard.upsert({
        where: { questionId: dto.questionId },
        update: {},
        create: {
          questionId: dto.questionId,
          front: dto.front ?? question.text ?? '',
          back: dto.back ?? question.explanation ?? '',
          difficulty: question.difficulty,
          tags: question.tags,
          hints: [],
        },
      });
    } else {
      // If no questionId, create a standalone flashcard
      flashcard = await this.prisma.flashcard.create({
        data: {
          front: dto.front ?? dto.question ?? dto.content ?? '',
          back: dto.back ?? dto.answer ?? '',
          difficulty: dto.difficulty
            ? (dto.difficulty as QuestionDifficulty)
            : QuestionDifficulty.medium,
          tags: dto.tags || [],
          hints: dto.hints || [],
        },
      });
    }

    // Now, create or update UserFlashcardProgress for this user and flashcard
    await this.prisma.userFlashcardProgress.upsert({
      where: {
        userId_flashcardId: {
          userId,
          flashcardId: flashcard.id,
        },
      },
      update: {}, // No updates on upsert if it exists, just ensure it's there
      create: {
        userId,
        flashcardId: flashcard.id,
        easeFactor: 2.5,
        interval: 0,
        nextReview: new Date(),
        correctStreak: 0,
        lastReview: null,
        repetitions: 0,
      },
    });

    // The method returns Flashcard, so we return the created/found flashcard
    // The user-specific progress is handled by userFlashcardProgress
    return flashcard;
  }

  @ApiOperation({ summary: 'Update a flashcard after review' })
  @ApiResponse({
    status: 200,
    description: 'Flashcard updated successfully',
    type: Object,
  })
  async updateCard(
    userFlashcardProgressId: string,
    quality: number,
    userId: string,
    idempotencyKey: string,
  ): Promise<UserFlashcardProgress> {
    if (!Number.isInteger(quality) || quality < 0 || quality > 5) {
      throw new BadRequestException('Quality must be an integer between 0 and 5');
    }
    if (
      typeof idempotencyKey !== 'string' ||
      idempotencyKey.trim().length === 0 ||
      idempotencyKey.length > 200
    ) {
      throw new BadRequestException(
        'An idempotency key of at most 200 characters is required.',
      );
    }

    const reviewedAt = new Date();
    const updatedUserProgress = await this.prisma.$transaction(async (tx) => {
      const userProgress = await tx.userFlashcardProgress.findFirst({
        where: { id: userFlashcardProgressId, userId },
      });
      if (!userProgress) {
        throw new NotFoundException('User flashcard progress not found');
      }
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { preferences: true },
      });
      if (!user) throw new NotFoundException('User not found');
      const settings = readReviewSettings(user.preferences);

      const sourceKey = `flashcard-review:${userId}:${idempotencyKey}`;
      const sourceFingerprint = JSON.stringify({
        userFlashcardProgressId,
        quality,
      });
      const activity = await tx.userActivity.createMany({
        data: [
          {
            userId,
            sourceKey,
            type: UserActivityType.FLASHCARD_REVIEW,
            description: 'Reviewed a flashcard',
            details: { sourceFingerprint },
            createdAt: reviewedAt,
          },
        ],
        skipDuplicates: true,
      });
      if (activity.count === 0) {
        const existingActivity = await tx.userActivity.findUnique({
          where: { sourceKey },
          select: { details: true },
        });
        const details = existingActivity?.details;
        if (
          !details ||
          typeof details !== 'object' ||
          !('sourceFingerprint' in details) ||
          details.sourceFingerprint !== sourceFingerprint
        ) {
          throw new ConflictException(
            'The idempotency key was already used for a different flashcard review.',
          );
        }
        return userProgress;
      }

      let interval: number;
      let nextReview: Date;
      let easeFactor = userProgress.easeFactor;
      let repetitions: number;
      let correctStreak: number;
      let schedulingState: Prisma.InputJsonValue | typeof Prisma.DbNull;
      if (settings.algorithm === 'fsrs') {
        const card = deserializeFsrsCard(
          userProgress.schedulingState,
          userProgress,
          reviewedAt,
        );
        const grade =
          quality <= 2
            ? Rating.Again
            : quality === 3
              ? Rating.Hard
              : quality === 4
                ? Rating.Good
                : Rating.Easy;
        const result = fsrs().next(card, reviewedAt, grade);
        interval = Math.max(0, Math.round(result.card.scheduled_days));
        nextReview =
          interval > 0
            ? dueAtLocalTime(reviewedAt, interval, settings.timeZone)
            : result.card.due;
        repetitions = result.card.reps;
        correctStreak =
          grade === Rating.Again ? 0 : userProgress.correctStreak + 1;
        schedulingState = {
          ...result.card,
          due: nextReview.toISOString(),
          last_review: reviewedAt.toISOString(),
        } as Prisma.InputJsonObject;
      } else {
        const sm2Card = {
          easeFactor: userProgress.easeFactor,
          interval: userProgress.interval,
          repetitions: userProgress.repetitions,
          correctStreak: userProgress.correctStreak,
          lastReviewDate: userProgress.lastReview || new Date(),
          nextReviewDate: userProgress.nextReview,
        };
        const result = this.sm2Algorithm.reviewCard(sm2Card, quality);
        interval = result.updated.interval;
        nextReview = dueAtLocalTime(
          reviewedAt,
          interval,
          settings.timeZone,
        );
        easeFactor = result.updated.easeFactor;
        repetitions = result.updated.repetitions;
        correctStreak = result.updated.correctStreak;
        schedulingState = Prisma.DbNull;
      }
      const progressUpdate = await tx.userFlashcardProgress.updateMany({
        where: {
          id: userFlashcardProgressId,
          userId,
          updatedAt: userProgress.updatedAt,
        },
        data: {
          easeFactor,
          interval,
          nextReview,
          lastReview: reviewedAt,
          correctStreak,
          repetitions,
          schedulingState,
        },
      });
      if (progressUpdate.count !== 1) {
        throw new ConflictException(
          'This flashcard was reviewed elsewhere. Refresh the session and try again.',
        );
      }
      const progress = await tx.userFlashcardProgress.findUniqueOrThrow({
        where: { id: userFlashcardProgressId },
      });

      const flashcardResult = await tx.flashcardResult.create({
        data: {
          userId,
          flashcardId: userProgress.flashcardId,
          passed: quality >= 3,
          attemptedAt: reviewedAt,
          sourceKey,
        },
      });

      await tx.userActivity.update({
        where: { sourceKey },
        data: {
          details: {
            sourceId: flashcardResult.id,
            sourceFingerprint,
            flashcardId: userProgress.flashcardId,
            passed: quality >= 3,
          },
        },
      });

      return progress;
    });

    // Invalidate Redis cache keys
    await this.redisService.del(`due_flashcards:${userId}`);
    this.logger.log(
      `Updated user flashcard progress ${userFlashcardProgressId} with quality ${quality}, next review in ${updatedUserProgress.interval} days`,
    );
    return updatedUserProgress;
  }
}
