from ts_runtime import run_typescript


def test_prediction_validation_empty_window_and_score_validation():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { PredictionValidatorService } =
  require('./src/modules/ai-analytics/services/prediction-validator.service.ts');
let linkedAttemptId = null;
let linkedActualPassed = null;
let linkedOutcomeDate = null;
let linkedPredictionQuery = null;
let predictionLookupCount = 0;
let attemptRecord = {
  userId: 'student-1',
  completedAt: new Date('2026-12-17T12:00:00.000Z'),
};
const prisma = {
  predictionValidation: {
    findMany: async () => [],
    findUnique: async ({ where }) =>
      linkedAttemptId === where.outcomeAttemptId ? { id: 'prediction-1' } : null,
    updateMany: async ({ where, data }) => {
      if (where.outcomeAttemptId === null && linkedAttemptId === null) {
        linkedAttemptId = data.outcomeAttemptId;
        linkedActualPassed = data.actualPassed;
        linkedOutcomeDate = data.actualOutcomeDate;
        return { count: 1 };
      }
      return { count: 0 };
    },
    create: async () => undefined,
    findFirst: async ({ where }) => {
      predictionLookupCount += 1;
      linkedPredictionQuery = where;
      return { id: 'prediction-1' };
    },
    update: async () => undefined,
  },
  quizAttempt: {
    findUnique: async () => attemptRecord,
  },
  userRole: { findMany: async () => [] },
  notification: { create: async () => undefined },
};
const service = new PredictionValidatorService(prisma);

(async () => {
  const report = await service.runValidation();
  assert.equal(report.totalValidated, 0);
  assert.equal(report.isAccurate, null);
  assert.equal(report.precision, 0);

  await assert.rejects(
    service.recordPrediction('user-1', 'assessment-1', 85),
    /predictedScore must be a finite probability between 0 and 1/,
  );

  await service.recordActualOutcome('student-1', 'topic-1', 0.8, true, 'attempt-1');
  await service.recordActualOutcome('student-1', 'topic-1', 0.8, true, 'attempt-1');
  assert.equal(linkedAttemptId, 'attempt-1');
  assert.equal(linkedActualPassed, true);
  assert.equal(linkedOutcomeDate.toISOString(), '2026-12-17T12:00:00.000Z');
  assert.deepEqual(linkedPredictionQuery.predictionDate, {
    lte: new Date('2026-12-17T12:00:00.000Z'),
  });
  attemptRecord = { userId: 'another-student', completedAt: new Date() };
  await service.recordActualOutcome('student-1', 'topic-1', 0.7, false, 'attempt-2');
  attemptRecord = { userId: 'student-1', completedAt: null };
  await service.recordActualOutcome('student-1', 'topic-1', 0.7, false, 'attempt-3');
  assert.equal(predictionLookupCount, 1);
  assert.equal(linkedAttemptId, 'attempt-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
