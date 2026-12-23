import { Prisma, QuestionVersion } from '@prisma/client';

export async function createQuestionVersion(
  transaction: Prisma.TransactionClient,
  questionId: string,
  createdBy: string,
  changeNote: string,
): Promise<QuestionVersion> {
  await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM questions WHERE id = ${questionId} FOR UPDATE
  `;

  const question = await transaction.question.findUniqueOrThrow({
    where: { id: questionId },
    include: { options: { orderBy: { order: 'asc' } } },
  });
  const latestVersion = await transaction.questionVersion.findFirst({
    where: { questionId },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  const version = await transaction.questionVersion.create({
    data: {
      questionId,
      version: (latestVersion?.version ?? 0) + 1,
      text: question.text,
      type: question.type,
      difficulty: question.difficulty,
      category: question.category,
      explanation: question.explanation,
      choices:
        question.choices === null
          ? Prisma.DbNull
          : (question.choices as Prisma.InputJsonValue),
      optionsSnapshot: JSON.parse(
        JSON.stringify(
          question.options.map(({ text, isCorrect, order }) => ({
            text,
            isCorrect,
            order,
          })),
        ),
      ) as Prisma.InputJsonValue,
      conceptsCovered: question.conceptsCovered,
      tags: question.tags,
      points: question.points,
      status: 'draft',
      changeNote,
      createdBy,
    },
  });

  await transaction.questionAuditEvent.create({
    data: {
      questionId,
      versionId: version.id,
      actorId: createdBy,
      action: 'version_created',
      reason: changeNote,
      after: { version: version.version, status: version.status },
    },
  });

  return version;
}
