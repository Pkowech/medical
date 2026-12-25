import { BadRequestException, Injectable } from '@nestjs/common';
import { Flashcard, QuestionDifficulty } from '@prisma/client';
import { PrismaService } from '../../../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../../../infrastructure/redis/redis.service';
import { SyncFlashcardDto } from '../../../../common/dto/flashcard.dto';
import { ApiOperation, ApiResponse } from '@nestjs/swagger';
import { QuestionNotFoundException } from '../../../../common/exceptions/not-found.exception';
import { findOrCreateStandaloneFlashcard } from './standalone-flashcard.util';

@Injectable()
export class FlashcardSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
  ) {}

  @ApiOperation({ summary: 'Sync flashcards for a user' })
  @ApiResponse({
    status: 200,
    description: 'Flashcards synced successfully',
    type: Array,
  })
  async syncCards(
    userId: string,
    cards: SyncFlashcardDto[],
  ): Promise<Flashcard[]> {
    if (!Array.isArray(cards) || cards.length > 100) {
      throw new BadRequestException('Sync must include at most 100 flashcards');
    }
    for (const [index, card] of cards.entries()) {
      if (
        !card.questionId &&
        (!card.front?.trim() || !card.back?.trim())
      ) {
        throw new BadRequestException(
          `Synced card ${index + 1} requires a question ID or non-empty front and back content`,
        );
      }
    }

    const syncedFlashcards = await this.prisma.$transaction(async (tx) => {
      const result: Flashcard[] = [];
      for (const card of cards) {
        let flashcard: Flashcard;
        if (card.questionId) {
          const question = await tx.question.findUnique({
            where: { id: card.questionId },
          });
          if (!question) {
            throw new QuestionNotFoundException(card.questionId);
          }
          flashcard = await tx.flashcard.upsert({
            where: { questionId: card.questionId },
            update: {},
            create: {
              questionId: card.questionId,
              front: card.front ?? question.text ?? '',
              back: card.back ?? question.explanation ?? '',
              difficulty: question.difficulty,
              tags: question.tags,
              hints: [],
            },
          });
        } else {
          const front = card.front?.trim();
          const back = card.back?.trim();
          if (!front || !back) {
            throw new BadRequestException(
              'Standalone synced cards require non-empty front and back content',
            );
          }
          flashcard = await findOrCreateStandaloneFlashcard(tx, {
            front,
            back,
            difficulty: card.difficulty ?? QuestionDifficulty.medium,
            tags: card.tags ?? [],
            hints: card.hints ?? [],
          });
        }

        await tx.userFlashcardProgress.upsert({
          where: {
            userId_flashcardId: { userId, flashcardId: flashcard.id },
          },
          update: {},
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
        result.push(flashcard);
      }
      return Array.from(new Map(result.map((card) => [card.id, card])).values());
    });
    await this.redisService.del(`due_flashcards:${userId}`);
    return syncedFlashcards;
  }
}
