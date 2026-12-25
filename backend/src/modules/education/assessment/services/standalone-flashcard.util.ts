import { createHash } from 'node:crypto';
import { Flashcard, Prisma, QuestionDifficulty } from '@prisma/client';

export interface StandaloneFlashcardContent {
  front: string;
  back: string;
  difficulty: QuestionDifficulty;
  tags: string[];
  hints: string[];
}

export async function findOrCreateStandaloneFlashcard(
  transaction: Prisma.TransactionClient,
  content: StandaloneFlashcardContent,
): Promise<Flashcard> {
  const contentHash = createHash('sha256')
    .update(
      JSON.stringify([
        content.front,
        content.back,
        content.difficulty,
        [...new Set(content.tags)].sort(),
        content.hints,
      ]),
    )
    .digest('hex');
  const existing = await transaction.flashcard.findUnique({
    where: { contentHash },
  });
  if (existing) return existing;

  const legacy = await transaction.flashcard.findFirst({
    where: {
      questionId: null,
      contentHash: null,
      front: content.front,
      back: content.back,
      difficulty: content.difficulty,
      tags: { equals: content.tags },
      hints: { equals: content.hints },
    },
    select: { id: true },
  });
  if (legacy) {
    const adopted = await transaction.flashcard.updateMany({
      where: { id: legacy.id, contentHash: null },
      data: { contentHash },
    });
    if (adopted.count === 1) {
      return transaction.flashcard.findUniqueOrThrow({
        where: { id: legacy.id },
      });
    }
    const concurrentlyAdopted = await transaction.flashcard.findUnique({
      where: { contentHash },
    });
    if (concurrentlyAdopted) return concurrentlyAdopted;
  }

  return transaction.flashcard.upsert({
    where: { contentHash },
    update: {},
    create: { ...content, contentHash },
  });
}
