from ts_runtime import run_typescript


def test_blueprint_readiness_uses_completed_attempts_and_unique_question_evidence():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningPathType, FocusContext } = require('@prisma/client');
const { BlueprintService } =
  require('./src/modules/education/assessment/services/blueprint.service.ts');
const service = Object.create(BlueprintService.prototype);
service.logger = { warn() {} };
const mappings = [{
  topicId: 'topic-1',
  weight: 1,
  focusContext: FocusContext.THEORY,
  topic: { name: 'Anatomy' },
}];
service.prisma = {
  learningPath: {
    findUnique: async () => ({
      id: 'blueprint-1',
      title: 'Board exam',
      status: 'published',
      createdBy: 'user-1',
      pathType: LearningPathType.EXAM_BLUEPRINT,
      blueprintMappings: mappings,
    }),
  },
  userResponse: {
    findMany: async query => {
      assert.deepEqual(query.where.attempt.is, {
        userId: 'user-1',
        completedAt: { not: null },
      });
      return responses;
    },
  },
};
const completedAt = new Date('2026-11-20T12:00:00Z');
const responses = [
  response('attempt-1', 'question-1', 5, true, '2026-11-19T10:00:00Z', completedAt),
  response('attempt-1', 'question-2', 0, false, '2026-11-19T10:01:00Z', completedAt),
  response('attempt-1', 'question-2', 5, true, '2026-11-19T10:02:00Z', completedAt),
  response('attempt-2', 'question-3', 4, true, '2026-11-20T10:00:00Z', new Date('2026-11-21T12:00:00Z')),
  response('attempt-incomplete', 'question-4', 0, false, '2026-11-22T10:00:00Z', null),
];

function response(attemptId, questionId, score, isCorrect, createdAt, completedAt) {
  return {
    attemptId,
    questionId,
    score,
    isCorrect,
    createdAt: new Date(createdAt),
    attempt: {
      completedAt,
      timeTaken: null,
      quizId: 'quiz-1',
      quiz: { timeLimit: null, examPaper: null },
    },
    question: {
      topicIds: ['topic-1'],
      quizQuestions: [{ quizId: 'quiz-1', marks: null, points: 5 }],
    },
  };
}

(async () => {
  const result = await service.calculateBoardReadiness('user-1', 'blueprint-1');
  const topic = result.topicBreakdown[0];
  assert.equal(topic.rawScore, 90);
  assert.equal(topic.evidenceCount, 2);
  assert.equal(topic.sampleSize, 2);
  assert.equal(topic.assessedQuestions, 3);
  assert.equal(topic.evidenceStatus, 'insufficient_evidence');
  assert.equal(result.coveragePercentage, 100);
  assert.equal(result.readinessScore, 90);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
