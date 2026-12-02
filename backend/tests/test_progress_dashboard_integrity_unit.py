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
  assert.ok(result[0].lastStateUpdatedAt instanceof Date);
  assert.equal(result[1].evidenceCount, 1);
  assert.ok(result[1].lastStateUpdatedAt instanceof Date);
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
  getAssessmentTrends: async () => [],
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
  assert.equal(response.sectionStates.assessmentTrends, 'empty');
  assert.deepEqual(response.assessmentTrends, []);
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
      lastStateUpdatedAt: '2026-12-01T00:00:00.000Z',
      freshness: 'current',
    }],
    recentActivities: undefined,
    achievements: [],
    upcomingDeadlines: [],
    flashcards: {
      totalCards: 0,
      due: 0,
      mastered: 0,
      notMastered: 0,
      avgEaseFactor: null,
      averageInterval: null,
      status: 'empty',
    },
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
assert.equal(roundTrip.progress.flashcards.status, 'empty');
assert.equal(roundTrip.progress.flashcards.avgEaseFactor, null);
assert.equal('analytics' in roundTrip, false);
assert.equal('peerComparison' in roundTrip.progress, false);
assert.equal('userId' in roundTrip.progress, false);
"""
    )


def test_assessment_trends_count_completed_attempts_and_retries_by_utc_month():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const history = [
  { completedAt: new Date('2026-11-30T23:59:00Z'), percentage: 80 },
  { completedAt: new Date('2026-11-15T12:00:00Z'), percentage: 60 },
  { completedAt: new Date('2026-12-01T00:01:00Z'), percentage: 0 },
  { completedAt: null, percentage: 100 },
];
let query;
service.prisma = {
  quizAttempt: {
    findMany: async args => {
      query = args;
      return history.filter(attempt =>
        args.where.completedAt.not === null ? attempt.completedAt !== null : true,
      );
    },
  },
};

(async () => {
  const trends = await service.getAssessmentTrends('learner-1');
  assert.deepEqual(query.where, {
    userId: 'learner-1',
    completedAt: { not: null },
  });
  assert.deepEqual(query.select, { completedAt: true, percentage: true });
  assert.deepEqual(trends, [
    { month: '2026-11', averagePercentage: 70, attemptCount: 2 },
    { month: '2026-12', averagePercentage: 0, attemptCount: 1 },
  ]);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_dashboard_assessment_trend_failure_is_unavailable_not_empty():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressController } =
  require('./src/modules/education/courses/controllers/progress.controller.ts');
const controller = Object.create(ProgressController.prototype);
controller.progressService = {
  getUserOverallProgress: async () => ({ stats: {
    totalCourses: 0, totalStudyTime: 0,
    weeklyStudyTime: Array.from({ length: 7 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`, minutes: 0,
    })),
  } }),
  getCourseProgress: async () => [],
  getAssessmentTrends: async () => { throw new Error('quiz query failed'); },
  getEnrolledUnitsDashboard: async () => [],
  getUserActivities: async () => [],
  getPeerComparison: async () => null,
  getUserStreaks: async () => ({ currentStreak: 0, lastActivityDate: null }),
  getUserAchievements: async () => [],
};
controller.studyService = {
  getDeadlines: async () => [],
  getDueReviews: async () => [],
};

(async () => {
  const response = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(response.sectionStates.assessmentTrends, 'unavailable');
  assert.equal(response.assessmentTrends, null);
  assert.ok(response.unavailableSections.includes('assessmentTrends'));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_course_progress_preserves_enrollment_when_calculation_is_unavailable():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
service.prisma = {
  courseEnrollment: {
    findMany: async () => [{
      userId: 'learner-1',
      courseId: 'course-1',
      enrolledAt: new Date('2026-12-01T00:00:00Z'),
      course: {
        id: 'course-1', title: 'Cardiology', name: 'Cardiology',
        estimatedHours: 20,
      },
    }],
  },
};
service.calculateCourseProgress = async () => undefined;

(async () => {
  const courses = await service.getCourseProgress('learner-1');
  assert.equal(courses.length, 1);
  assert.equal(courses[0].courseId, 'course-1');
  assert.equal(courses[0].progressPercentage, null);
  assert.equal(courses[0].completedUnits, null);
  assert.equal(courses[0].estimatedHours, 20);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_dashboard_marks_enrolled_courses_with_missing_progress_as_partial():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressController } =
  require('./src/modules/education/courses/controllers/progress.controller.ts');
const controller = Object.create(ProgressController.prototype);
controller.progressService = {
  getUserOverallProgress: async () => ({ stats: {
    totalCourses: 1, totalStudyTime: 0,
    weeklyStudyTime: Array.from({ length: 7 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`, minutes: 0,
    })),
  } }),
  getCourseProgress: async () => [{
    courseId: 'course-1', progressPercentage: null,
  }],
  getAssessmentTrends: async () => [],
  getEnrolledUnitsDashboard: async () => [],
  getUserActivities: async () => [],
  getPeerComparison: async () => null,
  getUserStreaks: async () => ({ currentStreak: 0, lastActivityDate: null }),
  getUserAchievements: async () => [],
};
controller.studyService = {
  getDeadlines: async () => [],
  getDueReviews: async () => [],
};

(async () => {
  const response = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(response.status, 'partial');
  assert.equal(response.sectionStates.courses, 'partial');
  assert.deepEqual(response.partialSections, ['courses']);
  assert.equal(response.courses[0].progressPercentage, null);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_course_progress_summary_uses_estimated_hours_only_when_all_weights_exist():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const enrollments = [
  { userId: 'learner-1', courseId: 'short', enrolledAt: new Date(),
    course: { id: 'short', title: 'Short course', estimatedHours: 10 } },
  { userId: 'learner-1', courseId: 'long', enrolledAt: new Date(),
    course: { id: 'long', title: 'Long course', estimatedHours: 30 } },
];
service.redisService = { get: async () => null, set: async () => {} };
service.logger = { log: () => {}, error: console.error };
service.prisma = { courseEnrollment: { findMany: async () => enrollments } };
service.calculateCourseProgress = async (_userId, courseId) => ({
  percentage: courseId === 'short' ? 50 : 100,
});
service.calculateUserStats = async () => ({ totalCourses: 2 });

(async () => {
  const summary = await service.getUserOverallProgress('learner-1');
  assert.equal(summary.stats.averageCourseProgress, 88);
  assert.equal(summary.stats.totalCourses, 2);

  enrollments[1].course.estimatedHours = 0;
  const unweighted = await service.getUserOverallProgress('learner-1');
  assert.equal(unweighted.stats.averageCourseProgress, null);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_flashcard_statistics_preserve_scheduling_counts_and_empty_averages():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardSchedulingService } =
  require('./src/modules/education/assessment/services/flashcard-scheduling.service.ts');
const service = Object.create(FlashcardSchedulingService.prototype);
const future = new Date(Date.now() + 60_000);
const past = new Date(Date.now() - 60_000);
const stats = async cards => {
  service.prisma = { userFlashcardProgress: { findMany: async () => cards } };
  return service.getCardStats('learner-1');
};
const card = (easeFactor, interval, correctStreak, nextReview) => ({
  easeFactor, interval, correctStreak, repetitions: 2, nextReview,
});

(async () => {
  const empty = await stats([]);
  assert.equal(empty.totalCards, 0);
  assert.equal(empty.avgEaseFactor, null);
  assert.equal(empty.averageInterval, null);
  assert.equal(empty.dueToday, 0);

  const normal = await stats([
    card(2.2, 4, 1, past),
    card(2.8, 40, 3, future),
  ]);
  assert.equal(normal.totalCards, 2);
  assert.equal(normal.dueToday, 1);
  assert.equal(normal.mastered, 1);
  assert.equal(normal.notMastered, 1);
  assert.equal(normal.avgEaseFactor, 2.5);
  assert.equal(normal.averageInterval, 22);

  const allMastered = await stats([
    card(2.5, 30, 2, future),
    card(2.5, 45, 4, past),
  ]);
  assert.equal(allMastered.mastered, 2);
  assert.equal(allMastered.notMastered, 0);

  const allDue = await stats([
    card(2.5, 1, 0, past),
    card(2.5, 2, 1, past),
  ]);
  assert.equal(allDue.dueToday, 2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_frontend_dashboard_mappers_keep_partial_and_unavailable_metrics_nullable():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const helpers = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/services/progressDataMappers.ts',
));

const failed = helpers.mapFlashcardStats({ status: 'rejected', reason: new Error('offline') });
assert.equal(failed.status, 'unavailable');
assert.equal(failed.due, null);
assert.equal(failed.mastered, null);
assert.equal(failed.notMastered, null);

const partial = helpers.mapFlashcardStats({
  status: 'fulfilled',
  value: { totalCards: 3, dueToday: 1, mastered: 1 },
});
assert.equal(partial.status, 'partial');
assert.equal(partial.due, 1);
assert.equal(partial.notMastered, null);

const empty = helpers.mapFlashcardStats({
  status: 'fulfilled',
  value: {
    totalCards: 0, dueToday: 0, mastered: 0, notMastered: 0,
    avgEaseFactor: null, averageInterval: null,
  },
});
assert.equal(empty.status, 'empty');
assert.equal(empty.avgEaseFactor, null);

const trends = helpers.mapAssessmentTrendData([
  { month: '2026-12', averagePercentage: 0, attemptCount: 1 },
  { month: '2026-11', averagePercentage: 70, attemptCount: 2 },
]);
assert.equal(trends.state, 'available');
assert.deepEqual(trends.trends.map(item => item.scoreCount), [2, 1]);
assert.equal(helpers.mapAssessmentTrendData(undefined).state, 'unavailable');

const emptyCourses = helpers.mapCourseProgressData([]);
assert.equal(emptyCourses.state, 'empty');
assert.equal(emptyCourses.enrollmentCount, 0);
const weightedCourses = helpers.mapCourseProgressData([
  { id: 'small', progressPercentage: 50, estimatedHours: 10 },
  { id: 'large', progressPercentage: 100, estimatedHours: 30 },
]);
assert.equal(weightedCourses.state, 'available');
assert.equal(weightedCourses.weightedProgress, 88);
const unknownProgress = helpers.mapCourseProgressData([
  { id: 'enrolled', progressPercentage: null, estimatedHours: 10 },
]);
assert.equal(unknownProgress.state, 'partial');
assert.equal(unknownProgress.courses.length, 1);
assert.equal(unknownProgress.courses[0].progressPercentage, null);
assert.equal(helpers.mapCourseProgressData({}).state, 'unavailable');

const activity = helpers.mapCanonicalActivity({
  id: 'activity-1',
  type: 'topic_completed',
  title: 'Topic completed',
  createdAt: '2026-03-15T12:00:00.000Z',
  details: { courseId: 'course-1', unitId: 'unit-1', topicId: 'topic-1', score: 85 },
  durationMinutes: 45,
  syncStatus: 'pending',
});
assert.equal(activity.id, 'activity-1');
assert.equal(activity.type, 'topic_completed');
assert.equal(activity.date, '2026-03-15T12:00:00.000Z');
assert.equal(activity.courseId, 'course-1');
assert.equal(activity.unitId, 'unit-1');
assert.equal(activity.topicId, 'topic-1');
assert.equal(activity.score, 85);
assert.equal('durationMinutes' in activity, false);
assert.equal('syncStatus' in activity, false);
"""
    )


def test_invalid_bkt_probability_attempts_and_timestamp_fail_closed():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AssessmentAnalyticsService } =
  require('./src/modules/ai-analytics/services/assessment-analytics.service.ts');
const buildService = state => {
  const service = Object.create(AssessmentAnalyticsService.prototype);
  service.prisma = { userSkillState: { findMany: async () => [state] } };
  return service;
};
const makeState = (overrides = {}) => ({
  userId: 'learner-1', skillId: 'skill-1', attempts: 0, pKnown: 0.5,
  lastUpdated: new Date(), skill: { id: 'skill-1', name: 'Skill', unitId: null, unit: null },
  ...overrides,
});

(async () => {
  for (const invalid of [
    makeState({ pKnown: Number.NaN }),
    makeState({ pKnown: 1.01 }),
    makeState({ pKnown: -0.01 }),
    makeState({ attempts: -1 }),
    makeState({ attempts: 1.5 }),
    makeState({ lastUpdated: new Date('invalid') }),
    makeState({ lastUpdated: new Date(Date.now() + 60_000) }),
  ]) {
    await assert.rejects(() => buildService(invalid).getTopicMastery('learner-1'));
  }
  const zeroEvidence = await buildService(makeState()).getTopicMastery('learner-1');
  assert.equal(zeroEvidence[0].evidenceSufficiency, 'no_evidence');
  assert.equal(zeroEvidence[0].evidenceCount, 0);
  assert.ok(zeroEvidence[0].lastStateUpdatedAt instanceof Date);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_export_preserves_unavailable_flashcard_status_without_fabricated_counts():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const { buildProgressExportPayload } = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/components/progress/progressExportPayload.ts',
));
const payload = buildProgressExportPayload({
  overallProgress: null,
  flashcards: {
    totalCards: null, due: null, mastered: null, notMastered: null,
    avgEaseFactor: null, averageInterval: null, status: 'unavailable',
  },
  sectionStates: { flashcards: 'unavailable' },
});
assert.deepEqual(payload.progress.flashcards, {
  totalCards: null,
  due: null,
  mastered: null,
  notMastered: null,
  avgEaseFactor: null,
  averageInterval: null,
  status: 'unavailable',
});
assert.equal(payload.progress.sectionStates.flashcards, 'unavailable');
"""
    )
