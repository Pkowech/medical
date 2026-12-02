from ts_runtime import run_typescript


def test_mastery_contract_distinguishes_missing_unvalidated_stale_and_current():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AssessmentAnalyticsService } =
  require('./src/modules/ai-analytics/services/assessment-analytics.service.ts');
const service = Object.create(AssessmentAnalyticsService.prototype);
const now = Date.now();
const topic = (skillId, attempts, lastUpdated, pKnown = 0.4) => ({
  userId: 'learner-1',
  skillId,
  attempts,
  pKnown,
  lastUpdated: new Date(lastUpdated),
  skill: {
    id: skillId,
    name: skillId,
    unitId: null,
    unit: null,
  },
});
const states = [
  topic('no-evidence', 0, now),
  topic('unvalidated-evidence', 1, now - 1_000),
  topic('stale-evidence', 4, now - 31 * 24 * 60 * 60 * 1000, 0.2),
  topic('current-evidence', 5, now - 1_000, 0.65),
];
let query;
service.prisma = {
  userSkillState: {
    findMany: async args => {
      query = args;
      return states;
    },
  },
};

(async () => {
  const result = await service.getTopicMastery('learner-1');
  assert.deepEqual(query.where, { userId: 'learner-1' });
  assert.deepEqual(
    result.map(({ topicId, evidenceSufficiency, freshness }) => ({
      topicId,
      evidenceSufficiency,
      freshness,
    })),
    [
      { topicId: 'no-evidence', evidenceSufficiency: 'no_evidence', freshness: 'unknown' },
      { topicId: 'unvalidated-evidence', evidenceSufficiency: 'not_calibrated', freshness: 'current' },
      { topicId: 'stale-evidence', evidenceSufficiency: 'not_calibrated', freshness: 'stale' },
      { topicId: 'current-evidence', evidenceSufficiency: 'not_calibrated', freshness: 'current' },
    ],
  );
  assert.equal(result[0].lastEvidenceAt, null);
  assert.equal(result[1].evidenceCount, 1);
  assert.ok(result[1].lastEvidenceAt instanceof Date);
  assert.equal(result[2].pKnown, 0.2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_mastery_self_route_uses_authenticated_principal():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { BlueprintController } =
  require('./src/modules/education/assessment/controllers/blueprint.controller.ts');
const controller = Object.create(BlueprintController.prototype);
let requestedUserId;
controller.analyticsService = {
  getTopicMastery: async userId => {
    requestedUserId = userId;
    return [];
  },
};

(async () => {
  await controller.getMyMastery({ user: { id: 'authenticated-learner' } });
  assert.equal(requestedUserId, 'authenticated-learner');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_dashboard_marks_failed_sections_unavailable_and_empty_sections_empty():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressController } =
  require('./src/modules/education/courses/controllers/progress.controller.ts');
const controller = Object.create(ProgressController.prototype);
const emptyWeek = Array.from({ length: 7 }, (_, index) => ({
  date: `2026-11-${String(index + 1).padStart(2, '0')}`,
  minutes: 0,
}));
controller.progressService = {
  getUserOverallProgress: async () => ({
    stats: {
      totalCourses: 0,
      totalStudyTime: 0,
      weeklyStudyTime: emptyWeek,
      analyticsAvailable: true,
      progressTrends: [],
    },
  }),
  getCourseProgress: async () => [],
  getEnrolledUnitsDashboard: async () => [],
  getUserActivities: async () => { throw new Error('activity query failed'); },
  getPeerComparison: async () => null,
  getUserStreaks: async () => ({
    currentStreak: 0,
    longestStreak: 0,
    lastActivityDate: null,
  }),
  getUserAchievements: async () => [],
};
controller.studyService = {
  getDeadlines: async () => [],
  getDueReviews: async () => [],
};

(async () => {
  const response = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(response.status, 'partial');
  assert.equal(response.sectionStates.activities, 'unavailable');
  assert.equal(response.sectionStates.courses, 'empty');
  assert.equal(response.sectionStates.weeklyStudyTime, 'empty');
  assert.equal(response.activities.length, 0);
  assert.ok(response.unavailableSections.includes('activities'));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_study_summary_excludes_negative_durations_from_aggregates():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
let aggregateWhere;
let sessionsWhere;
service.prisma = {
  studySession: {
    aggregate: async ({ where }) => {
      aggregateWhere = where;
      return { _sum: { duration: 120 }, _avg: { duration: 60 } };
    },
    findMany: async ({ where }) => {
      sessionsWhere = where;
      return [
        { duration: 60, endTime: new Date('2026-12-01T10:00:00Z') },
        { duration: 60, endTime: new Date('2026-12-02T10:00:00Z') },
      ];
    },
  },
};

(async () => {
  const summary = await service.getStudyTimeSummary('learner-1');
  assert.deepEqual(aggregateWhere.duration, { gte: 0 });
  assert.deepEqual(sessionsWhere.duration, { gte: 0 });
  assert.equal(summary.totalMinutes, 120);
  assert.equal(summary.weeklySessionCount, 2);
  assert.equal(summary.averageSessionDuration, 60);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_progress_export_payload_preserves_partial_state_and_separates_metrics():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const { buildProgressExportPayload } = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/components/progress/progressExportPayload.ts',
));
const payload = buildProgressExportPayload(
  {
    status: 'partial',
    sectionStates: {
      activities: 'unavailable',
      mastery: 'available',
      weeklyStudyTime: 'empty',
    },
    dataWarnings: ['activities'],
    overallProgress: 50,
    coursesCompleted: 1,
    totalCourses: 2,
    streak: undefined,
    stats: { studyHours: 2, averageScore: 80 },
    performanceTrends: [{ month: 'Dec 26', score: 80, hours: 0, scoreCount: 2 }],
    weeklyProgress: [{ day: 'Tue', hours: 0 }],
    masteryTopics: [{
      topicId: 'topic-1',
      topicName: 'Topic',
      courseId: null,
      courseName: null,
      unitId: null,
      unitName: null,
      pKnown: 0.4,
      evidenceCount: 2,
      evidenceSufficiency: 'not_calibrated',
      lastEvidenceAt: '2026-12-01T00:00:00.000Z',
      freshness: 'current',
    }],
    recentActivities: undefined,
    achievements: [],
    upcomingDeadlines: [],
    flashcards: { due: 0, mastered: 0, learning: 0, status: 'empty' },
  },
  new Date('2026-12-02T10:00:00.000Z'),
);
const roundTrip = JSON.parse(JSON.stringify(payload));

assert.equal(roundTrip.schema, 'medtrack-progress-export');
assert.equal(roundTrip.schemaVersion, 1);
assert.equal(roundTrip.exportedAt, '2026-12-02T10:00:00.000Z');
assert.equal(roundTrip.status, 'partial');
assert.equal(roundTrip.progress.stats.averageScore, 80);
assert.equal(roundTrip.progress.masteryTopics[0].pKnown, 0.4);
assert.equal(roundTrip.progress.weeklyProgress[0].hours, 0);
assert.equal(roundTrip.progress.sectionStates.activities, 'unavailable');
assert.equal(roundTrip.progress.sectionStates.weeklyStudyTime, 'empty');
assert.equal('analytics' in roundTrip, false);
assert.equal('peerComparison' in roundTrip.progress, false);
assert.equal('userId' in roundTrip.progress, false);
"""
    )
