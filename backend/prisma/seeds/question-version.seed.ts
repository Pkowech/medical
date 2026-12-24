import { Prisma, PrismaClient } from '@prisma/client';

type QuestionVersionWriter = PrismaClient | Prisma.TransactionClient;

/**
 * QuizQuestion now pins an immutable question version. Seeded questions created
 * before this requirement receive an initial published snapshot on first use.
 */
export async function ensureQuestionVersionId(
  db: QuestionVersionWriter,
  questionId: string,
): Promise<string> {
  const latestVersion = await db.questionVersion.findFirst({
    where: { questionId },
    orderBy: { version: 'desc' },
    select: { id: true, version: true, status: true },
  });
  if (latestVersion?.status === 'published') return latestVersion.id;

  const question = await db.question.findUnique({
    where: { id: questionId },
    include: { options: { orderBy: { order: 'asc' } } },
  });
  if (!question) {
    throw new Error(`Cannot version missing seeded question ${questionId}`);
  }

  const snapshot = question.options.map((option) => ({
    id: option.id,
    text: option.text,
    isCorrect: option.isCorrect,
    explanation: option.explanation,
    order: option.order,
  }));

  const version = await db.questionVersion.create({
    data: {
      questionId: question.id,
      version: (latestVersion?.version ?? 0) + 1,
      text: question.text,
      type: question.type,
      difficulty: question.difficulty,
      category: question.category,
      explanation: question.explanation,
      choices: question.choices ?? Prisma.JsonNull,
      optionsSnapshot: snapshot as Prisma.InputJsonValue,
      conceptsCovered: question.conceptsCovered,
      tags: question.tags,
      points: question.points,
      status: 'published',
      createdBy: question.createdBy,
      publishedAt: new Date(),
    },
    select: { id: true },
  });
  return version.id;
}
