from ts_runtime import run_typescript


def test_grpc_assessment_analytics_normalizes_long_values_and_preserves_contract():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const {
  AssessmentAnalyticsService,
} = require('./src/modules/ai-analytics/services/assessment-analytics.service.ts');

const service = Object.create(AssessmentAnalyticsService.prototype);
const response = {
  userId: 'learner-1',
  quizId: '',
  overallScore: 82,
  averageScore: 82,
  totalAttempts: 2,
  recentScores: [80, 84],
  questionsAttempted: 20,
  correctAnswers: 16,
  timeTaken: { low: 900, high: 0, unsigned: true },
  timeSpent: 900,
  timePerQuestion: 45,
  averageTimePerQuestion: 45,
  difficultyBreakdown: [],
  categoryBreakdown: [{
    category: 'Cardiology',
    correct: 8,
    total: 10,
    score: 80,
    questionsAnswered: 10,
    averageTime: { low: 30, high: 0, unsigned: true },
    isStrength: false,
    isWeakness: true,
  }],
  learningTrends: [{ date: '2026-02-01', score: 80 }],
  progressTrend: { '2026-02-01': 80 },
  strengths: ['Anatomy'],
  weaknesses: ['Cardiology'],
};

const mapped = service.mapAssessmentPerformanceAnalytics(response);
assert.equal(mapped.timeTaken, 900);
assert.equal(mapped.categoryBreakdown[0].averageTime, 30);
assert.deepEqual(mapped.weakAreas, ['Cardiology']);
assert.deepEqual(mapped.weaknesses, ['Cardiology']);
assert.deepEqual(mapped.learningTrends, [{ date: '2026-02-01', score: 80 }]);
assert.deepEqual(mapped.progressTrend, { '2026-02-01': 80 });
assert.throws(
  () => service.mapAssessmentPerformanceAnalytics({ ...response, timeTaken: { invalid: true } }),
  /Invalid numeric value received for timeTaken/,
);
assert.match(service.getPerformanceAnalyticsCacheKey('learner-1'), /:v5$/);
"""
    )
