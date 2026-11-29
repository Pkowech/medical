import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../../../infrastructure/redis/redis.service';
import { SM2AlgorithmService } from './sm2-algorithm.service';

@Injectable()
export class QuizReviewIngestionService {
  private readonly logger = new Logger(QuizReviewIngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly sm2Algorithm: SM2AlgorithmService,
  ) {}

  async recordTopicQuizReviews(
    userId: string,
    topicId: string | null,
    answers: Array<{ questionId: string; isCorrect: boolean }>,
    attemptId: string,
  ): Promise<number> {
    const now = new Date();
    const scheduledCount = await this.prisma.$transaction(async (tx) => {
      let scheduled = 0;
      for (const answer of answers) {
        const question = await tx.question.findFirst({
          where: {
            id: answer.questionId,
            ...(topicId ? { topicIds: { has: topicId } } : {}),
          },
          include: { options: true },
        });
        if (!question) {
          this.logger.warn(
            `Skipping flashcard review for question ${answer.questionId}; it is not mapped to topic ${topicId ?? 'all topics'}.`,
          );
          continue;
        }
        const flashcard = await tx.flashcard.upsert({
          where: { questionId: question.id },
          update: {},
          create: {
            questionId: question.id,
            front: question.text,
            back:
              question.explanation ||
              question.options
                .filter((option) => option.isCorrect)
                .map((option) => option.text)
                .join('\n'),
            difficulty: question.difficulty,
            tags: question.tags,
            hints: [],
          },
        });
        const sourceKey = `quiz-review:${attemptId}:${answer.questionId}`;
        const resultClaim = await tx.flashcardResult.createMany({
          data: [
            {
              userId,
              flashcardId: flashcard.id,
              sourceKey,
              passed: answer.isCorrect,
              attemptedAt: now,
            },
          ],
          skipDuplicates: true,
        });
        if (resultClaim.count === 0) continue;

        const progress = await tx.userFlashcardProgress.upsert({
          where: {
            userId_flashcardId: { userId, flashcardId: flashcard.id },
          },
          update: {},
          create: {
            userId,
            flashcardId: flashcard.id,
            easeFactor: 2.5,
            interval: 0,
            repetitions: 0,
            correctStreak: 0,
            nextReview: now,
          },
        });
        const review = this.sm2Algorithm.reviewCard(
          {
            easeFactor: progress.easeFactor,
            interval: progress.interval,
            repetitions: progress.repetitions,
            correctStreak: progress.correctStreak,
            lastReviewDate: progress.lastReview ?? undefined,
            nextReviewDate: progress.nextReview,
          },
          answer.isCorrect ? 4 : 2,
        );

        await tx.userFlashcardProgress.update({
          where: { id: progress.id },
          data: {
            easeFactor: review.updated.easeFactor,
            interval: review.updated.interval,
            repetitions: review.updated.repetitions,
            correctStreak: review.updated.correctStreak,
            lastReview: now,
            nextReview: review.updated.nextReviewDate,
          },
        });

        scheduled += 1;
      }
      return scheduled;
    });

    await this.redisService.del(`due_flashcards:${userId}`);
    return scheduledCount;
  }
}
