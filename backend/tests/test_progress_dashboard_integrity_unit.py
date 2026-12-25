from pathlib import Path

from ts_runtime import run_typescript


def test_mastery_contract_distinguishes_missing_unvalidated_stale_and_current():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AssessmentAnalyticsService } =
  require('./src/modules/ai-analytics/services/assessment-analytics.service.ts');
const service = Object.create(AssessmentAnalyticsService.prototype);
service.logger = { warn() {} };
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
  topic('invalid-probability', 2, now, 1.1),
  topic('invalid-attempts', -1, now, 0.5),
  topic('invalid-timestamp', 2, 'not-a-date', 0.5),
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
      { topicId: 'no-evidence', evidenceSufficiency: 'no_evidence', freshness: 'current' },
      { topicId: 'unvalidated-evidence', evidenceSufficiency: 'not_calibrated', freshness: 'current' },
      { topicId: 'stale-evidence', evidenceSufficiency: 'not_calibrated', freshness: 'stale' },
      { topicId: 'current-evidence', evidenceSufficiency: 'not_calibrated', freshness: 'current' },
    ],
  );
  assert.ok(result[0].lastStateUpdatedAt instanceof Date);
  assert.equal(result[1].evidenceCount, 1);
  assert.ok(result[1].lastStateUpdatedAt instanceof Date);
  assert.equal(result[2].pKnown, 0.2);
  assert.ok(result.every(state => state.dataQuality === 'partial'));
  assert.equal(result.some(state => state.topicId.startsWith('invalid-')), false);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_mastery_rejects_all_invalid_persisted_states_as_unavailable():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AssessmentAnalyticsService } =
  require('./src/modules/ai-analytics/services/assessment-analytics.service.ts');
const service = Object.create(AssessmentAnalyticsService.prototype);
service.logger = { warn() {} };
service.prisma = {
  userSkillState: {
    findMany: async () => [{
      userId: 'learner-1',
      skillId: 'invalid',
      attempts: 2,
      pKnown: Number.NaN,
      lastUpdated: new Date(),
      skill: { id: 'invalid', name: 'Invalid', unitId: null, unit: null },
    }],
  },
};

(async () => {
  await assert.rejects(
    () => service.getTopicMastery('learner-1'),
    error => error.status === 503,
  );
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
let query;
service.prisma = {
  $queryRaw: async args => {
    query = args;
    return [
      { month: '2026-11', averagePercentage: 70, attemptCount: 2 },
      { month: '2026-12', averagePercentage: 0, attemptCount: 1 },
    ];
  },
};

(async () => {
  const trends = await service.getAssessmentTrends('learner-1', 90, 'course-1');
  assert.ok(query.sql.includes('date_trunc'));
  assert.ok(query.sql.includes("AT TIME ZONE 'UTC'"));
  assert.ok(query.sql.includes('attempt."completed_at" IS NOT NULL'));
  assert.ok(query.sql.includes('COUNT(*)'));
  assert.ok(query.sql.includes('COALESCE(quiz_unit'));
  assert.ok(query.values.includes('learner-1'));
  assert.ok(query.values.includes('course-1'));
  assert.equal(query.values.filter(value => value instanceof Date).length, 2);
  assert.deepEqual(trends, [
    { month: '2026-11', averagePercentage: 70, attemptCount: 2 },
    { month: '2026-12', averagePercentage: 0, attemptCount: 1 },
  ]);
  await assert.rejects(() => service.getAssessmentTrends('learner-1', 31));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_frontend_dashboard_mappers_keep_unavailable_and_empty_states_distinct():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const {
  mapCanonicalActivity,
  mapCourseProgressData,
  mapDeadlineData,
  mapFlashcardStats,
  mapMasteryData,
  mapWeeklyStudyTimeData,
} = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/services/progressDataMappers.ts',
));

assert.equal(mapCanonicalActivity({ title: 'No stable id', date: '2026-12-01' }), null);
assert.deepEqual(
  mapCanonicalActivity({
    id: 'activity-1',
    type: 'LEARNING',
    description: 'Completed topic',
    createdAt: '2026-12-01T10:00:00.000Z',
    details: { courseId: 'course-1', topicId: 'topic-1' },
  }),
  {
    id: 'activity-1',
    type: 'LEARNING',
    title: 'Completed topic',
    date: '2026-12-01T10:00:00.000Z',
    score: undefined,
    courseId: 'course-1',
    unitId: undefined,
    topicId: 'topic-1',
  },
);

assert.equal(mapCourseProgressData(null).state, 'unavailable');
assert.equal(mapCourseProgressData([]).state, 'empty');
const malformedEnrollment = mapCourseProgressData([{ id: 'course-1', title: 'Course' }]);
assert.equal(malformedEnrollment.state, 'partial');
assert.equal(malformedEnrollment.enrollmentCount, 1);
assert.equal(malformedEnrollment.courses[0].progressPercentage, null);
assert.equal(malformedEnrollment.weightedProgress, null);
assert.equal(mapCourseProgressData([{ title: 'Missing enrollment identifier' }]).state, 'partial');
const archivedAndCurrent = mapCourseProgressData([
  {
    id: 'archived-course',
    progressState: 'unavailable',
    progressPercentage: null,
    estimatedHours: 40,
    courseAvailabilityState: 'archived',
  },
  {
    id: 'current-course',
    progressPercentage: 50,
    estimatedHours: 10,
    courseAvailabilityState: 'available',
  },
  {
    id: 'draft-course',
    progressState: 'unavailable',
    progressPercentage: null,
    estimatedHours: 20,
    courseAvailabilityState: 'unpublished',
  },
]);
assert.equal(archivedAndCurrent.state, 'available');
assert.equal(archivedAndCurrent.weightedProgress, 50);
const emptyCurriculum = mapCourseProgressData([{
  id: 'empty-course',
  progressState: 'empty',
  progressPercentage: null,
  completedUnits: 0,
  totalUnits: 0,
  completedTopics: 0,
  totalTopics: 0,
  estimatedHours: 10,
  courseAvailabilityState: 'available',
}]);
assert.equal(emptyCurriculum.state, 'available');
assert.equal(emptyCurriculum.courses[0].progressState, 'empty');
assert.equal(emptyCurriculum.courses[0].progressPercentage, null);
assert.equal(emptyCurriculum.weightedProgress, null);
assert.equal(
  mapCourseProgressData([{
    id: 'course-1',
    progressPercentage: 0,
    completedTopics: 0,
    totalTopics: 3,
  }]).courses[0].totalTopics,
  3,
);

const mastery = mapMasteryData([{
  topicId: 'topic-1',
  topicName: 'Topic',
  courseId: null,
  courseName: null,
  unitId: null,
  unitName: null,
  pKnown: 0.4,
  evidenceCount: 2,
  evidenceSufficiency: 'not_calibrated',
  lastStateUpdatedAt: '2026-12-01T10:00:00.000Z',
  freshness: 'stale',
}, {
  topicId: 'bad-probability',
  topicName: 'Invalid',
  courseId: null,
  courseName: null,
  unitId: null,
  unitName: null,
  pKnown: 1.1,
  evidenceCount: 1,
  evidenceSufficiency: 'not_calibrated',
  lastStateUpdatedAt: '2026-12-01T10:00:00.000Z',
  freshness: 'current',
}]);
assert.equal(mastery.state, 'partial');
assert.equal(mastery.topics.length, 1);
assert.equal(mastery.topics[0].dataQuality, 'partial');
assert.equal(mapMasteryData([{
  topicId: 'bad-timestamp',
  topicName: 'Invalid',
  courseId: null,
  courseName: null,
  unitId: null,
  unitName: null,
  pKnown: 0.4,
  evidenceCount: 1,
  evidenceSufficiency: 'not_calibrated',
  lastStateUpdatedAt: 'invalid',
  freshness: 'current',
}]).state, 'unavailable');

const deadlines = mapDeadlineData([{
  id: 'deadline-1',
  title: 'Exam',
  dueDate: '2026-12-05T00:00:00.000Z',
  type: 'exam',
  priority: 'high',
  course: 'Course',
  courseId: 'course-1',
}, {
  id: 'deadline-bad',
  title: 'Bad date',
  dueDate: 'not-a-date',
  type: 'exam',
  priority: 'high',
  course: 'Course',
}], new Date('2026-12-02T10:00:00.000Z'));
assert.equal(deadlines.state, 'partial');
assert.equal(deadlines.deadlines.length, 1);
assert.equal(deadlines.deadlines[0].daysLeft, 3);
const studyDeadline = mapDeadlineData([{
  id: 'study-event',
  title: 'Study session',
  date: '2026-12-05T00:00:00.000Z',
  type: 'study',
  priority: 'medium',
  course: 'Course',
}], new Date('2026-12-02T10:00:00.000Z'));
assert.equal(studyDeadline.state, 'available');
assert.equal(studyDeadline.deadlines[0].type, 'schedule');
assert.equal(studyDeadline.deadlines[0].sourceType, 'study');
const mappedStudyMetadata = mapDeadlineData([{
  id: 'study-event',
  title: 'Study session',
  date: '2026-12-05T00:00:00.000Z',
  type: 'study',
  metadata: { studySessionId: 'session-1', source: 'planner' },
  priority: 'medium',
  course: 'Course',
}], new Date('2026-12-02T10:00:00.000Z'));
assert.deepEqual(
  mappedStudyMetadata.deadlines[0].metadata,
  { studySessionId: 'session-1', source: 'planner' },
);
assert.equal(mapDeadlineData([]).state, 'empty');
assert.equal(mapDeadlineData(null).state, 'unavailable');

const validEmptyWeek = Array.from({ length: 7 }, (_, index) => {
  const date = new Date(Date.UTC(2026, 11, 29 + index)).toISOString().slice(0, 10);
  return { date, minutes: 0 };
});
assert.equal(mapWeeklyStudyTimeData(validEmptyWeek).state, 'empty');
assert.equal(mapWeeklyStudyTimeData(validEmptyWeek).progress.length, 7);
assert.equal(mapWeeklyStudyTimeData([
  ...validEmptyWeek.slice(0, 3),
  { date: '2027-01-05', minutes: 20 },
  ...validEmptyWeek.slice(4),
]).state, 'partial');
const duplicateWeek = mapWeeklyStudyTimeData([
  ...validEmptyWeek,
  { date: validEmptyWeek[0].date, minutes: 60 },
]);
assert.equal(duplicateWeek.state, 'partial');
assert.equal(duplicateWeek.progress.some(day => day.date === validEmptyWeek[0].date), false);
assert.equal(mapWeeklyStudyTimeData([
  ...validEmptyWeek.slice(0, 6),
  { date: '2027-01-04', minutes: -1 },
]).state, 'partial');
assert.equal(mapWeeklyStudyTimeData([
  ...validEmptyWeek.slice(0, 6),
  { date: '2026-02-30', minutes: 1 },
]).state, 'partial');
assert.equal(mapWeeklyStudyTimeData([
  ...validEmptyWeek.slice(0, 6),
  { date: '2027-01-04', minutes: Number.POSITIVE_INFINITY },
]).state, 'partial');
assert.equal(mapWeeklyStudyTimeData([]).state, 'unavailable');

const cardStats = values => mapFlashcardStats({ status: 'fulfilled', value: values });
const emptyDeck = cardStats({
  totalCards: 0,
  dueToday: 0,
  mastered: 0,
  notMastered: 0,
  avgEaseFactor: null,
  averageInterval: null,
});
assert.equal(emptyDeck.status, 'empty');
assert.equal(emptyDeck.avgEaseFactor, null);
assert.equal(emptyDeck.averageInterval, null);

const normalDeck = cardStats({
  totalCards: 3,
  dueToday: 1,
  mastered: 1,
  notMastered: 2,
  avgEaseFactor: 2.4,
  averageInterval: 8,
});
assert.equal(normalDeck.status, 'available');
assert.equal(normalDeck.notMastered, 2);

const allMastered = cardStats({
  totalCards: 2,
  dueToday: 0,
  mastered: 2,
  notMastered: 0,
  avgEaseFactor: 2.5,
  averageInterval: 35,
});
assert.equal(allMastered.mastered, 2);
assert.equal(allMastered.status, 'available');

const allDue = cardStats({
  totalCards: 2,
  dueToday: 2,
  mastered: 0,
  notMastered: 2,
  avgEaseFactor: 2.1,
  averageInterval: 4,
});
assert.equal(allDue.due, 2);
assert.equal(allDue.status, 'available');

const failedRequest = mapFlashcardStats({
  status: 'rejected',
  reason: new Error('flashcard API unavailable'),
});
assert.equal(failedRequest.status, 'unavailable');
assert.equal(failedRequest.totalCards, null);
assert.equal(failedRequest.due, null);
assert.equal(failedRequest.notMastered, null);

const partialData = cardStats({
  totalCards: 2,
  dueToday: 0,
  mastered: 1,
  notMastered: undefined,
  avgEaseFactor: null,
  averageInterval: 5,
});
assert.equal(partialData.status, 'partial');
assert.equal(partialData.notMastered, null);
assert.equal(partialData.avgEaseFactor, null);
"""
    )


def test_progress_export_preserves_unavailable_flashcard_metrics():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const { buildProgressExportPayload } = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/components/progress/progressExportPayload.ts',
));
const payload = buildProgressExportPayload({
  status: 'partial',
  sectionStates: { flashcards: 'unavailable' },
  flashcards: {
    totalCards: null,
    due: null,
    mastered: null,
    notMastered: null,
    avgEaseFactor: null,
    averageInterval: null,
    status: 'unavailable',
  },
});
const exported = JSON.parse(JSON.stringify(payload));
assert.equal(exported.progress.sectionStates.flashcards, 'unavailable');
assert.equal(exported.progress.flashcards.status, 'unavailable');
assert.equal(exported.progress.flashcards.totalCards, null);
assert.equal(exported.progress.flashcards.due, null);
assert.equal(exported.progress.flashcards.notMastered, null);
"""
    )


def test_progress_export_preserves_active_filter_scope_and_attempt_weighting():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const { buildProgressExportPayload } = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/components/progress/progressExportPayload.ts',
));
const payload = buildProgressExportPayload({
  status: 'partial',
  overallProgress: 65,
  courseProgress: [
    { id: 'course-1', title: 'Course 1', progressPercentage: 50 },
    { id: 'course-2', title: 'Course 2', progressPercentage: 80 },
  ],
  recentActivities: [
    { id: 'activity-1', courseId: 'course-1', type: 'LEARNING', title: 'One', date: '' },
    { id: 'activity-2', courseId: 'course-2', type: 'LEARNING', title: 'Two', date: '' },
  ],
  masteryTopics: [
    { topicId: 'topic-1', courseId: 'course-1', pKnown: 0.4 },
    { topicId: 'topic-2', courseId: 'course-2', pKnown: 0.8 },
  ],
  upcomingDeadlines: [
    { id: 'deadline-1', courseId: 'course-1', title: 'One', date: '', type: 'exam', priority: 'high', course: 'Course 1', daysLeft: 1 },
    { id: 'deadline-2', courseId: 'course-2', title: 'Two', date: '', type: 'exam', priority: 'high', course: 'Course 2', daysLeft: 2 },
  ],
  performanceTrends: [
    { month: 'Nov', score: 60, scoreCount: 1 },
    { month: 'Dec', score: 90, scoreCount: 3 },
  ],
  weeklyProgress: [{ day: 'Tue', hours: 2 }],
  stats: { studyHours: 2, averageScore: 99 },
}, new Date('2026-12-02T10:00:00.000Z'), {
  rangeDays: 30,
  courseId: 'course-1',
});
const exported = JSON.parse(JSON.stringify(payload));
assert.deepEqual(exported.filters, { assessmentRangeDays: 30, courseId: 'course-1' });
assert.deepEqual(exported.progress.courseProgress.map(row => row.id), ['course-1']);
assert.deepEqual(exported.progress.recentActivities.map(row => row.id), ['activity-1']);
assert.deepEqual(exported.progress.masteryTopics.map(row => row.topicId), ['topic-1']);
assert.deepEqual(exported.progress.upcomingDeadlines.map(row => row.id), ['deadline-1']);
assert.equal(exported.progress.overallProgress, 50);
assert.equal(exported.progress.stats.averageScore, 82.5);
assert.equal(exported.progress.stats.averageScoreAttemptCount, 4);
assert.deepEqual(exported.progress.weeklyProgress, [{ day: 'Tue', hours: 2 }]);
assert.equal(exported.progress.stats.studyHours, 2);
assert.equal('userId' in exported.progress, false);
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
service.logger = { warn: () => {} };
service.prisma = {
  courseEnrollment: {
    findMany: async () => [{
      userId: 'learner-1', courseId: 'course-1',
      course: {
        id: 'course-1', title: 'Cardiology', name: 'Cardiology',
        estimatedHours: 20, status: 'published',
      },
    }],
  },
  progress: { findMany: async () => [] },
};
service.calculateCourseProgress = async () => undefined;

(async () => {
  const courses = await service.getCourseProgress('learner-1');
  assert.equal(courses.length, 1);
  assert.equal(courses[0].courseId, 'course-1');
  assert.equal(courses[0].progressPercentage, null);
  assert.equal(courses[0].completedUnits, null);
  assert.equal(courses[0].estimatedHours, 20);
  assert.equal(courses[0].progressState, 'unavailable');
  assert.equal(courses[0].lastAccessedAt, null);
  assert.equal(courses[0].lastAccessedAtState, 'empty');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_course_progress_isolates_failed_enrollments_and_uses_recorded_access():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const accessAt = new Date('2026-11-18T10:00:00Z');
const enrollments = ['valid', 'failed-one', 'failed-two'].map(courseId => ({
  userId: 'learner-1',
  courseId,
  course: { id: courseId, title: courseId, estimatedHours: 10, status: 'published' },
}));
const warnings = [];
service.logger = { warn: (...args) => warnings.push(args) };
service.calculateCourseProgressBatchFromDatabase = async () => new Map([
  ['valid', { percentage: 50, completedUnits: 1, totalUnits: 2 }],
]);
service.prisma = {
  courseEnrollment: { findMany: async () => enrollments },
  progress: {
    findMany: async () => [
      { courseId: 'valid', lastAccessedAt: accessAt },
    ],
  },
};
(async () => {
  const courses = await service.getCourseProgress('learner-1');
  assert.equal(courses.length, 3);
  assert.equal(courses[0].progressState, 'available');
  assert.equal(courses[0].progressPercentage, 50);
  assert.equal(courses[0].lastAccessedAt.toISOString(), accessAt.toISOString());
  assert.equal(courses[0].lastAccessedAtState, 'available');
  for (const failedCourse of courses.slice(1)) {
    assert.equal(failedCourse.progressState, 'unavailable');
    assert.equal(failedCourse.progressPercentage, null);
  }
  assert.equal(warnings.length, 0);

  service.prisma.courseEnrollment.findMany = async () => [];
  assert.deepEqual(await service.getCourseProgress('learner-1'), []);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_archived_course_enrollment_is_kept_with_progress_unavailable():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
let calculationCalled = false;
service.logger = { warn() {} };
service.prisma = {
  courseEnrollment: {
    findMany: async () => [{
      userId: 'learner-1',
      courseId: 'archived-course',
      course: {
        id: 'archived-course',
        title: 'Archived course',
        name: 'Archived course',
        estimatedHours: 12,
        status: 'archived',
      },
    }],
  },
  progress: { findMany: async () => [] },
};
service.calculateCourseProgress = async () => {
  calculationCalled = true;
  return { percentage: 80, completedUnits: 4, totalUnits: 5 };
};

(async () => {
  const [course] = await service.getCourseProgress('learner-1');
  assert.equal(calculationCalled, false);
  assert.equal(course.courseAvailabilityState, 'archived');
  assert.equal(course.progressState, 'unavailable');
  assert.equal(course.progressPercentage, null);
  assert.equal(course.title, 'Archived course');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_course_with_no_published_units_is_empty_not_zero_percent():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
service.logger = { warn() {} };
service.prisma = {
  courseEnrollment: {
    findMany: async () => [{
      userId: 'learner-1',
      courseId: 'empty-course',
      course: {
        id: 'empty-course',
        title: 'Empty curriculum',
        name: 'Empty curriculum',
        estimatedHours: 10,
        status: 'published',
      },
    }],
  },
  unit: { findMany: async () => [] },
  material: { findMany: async () => [] },
  progress: { findMany: async () => [] },
};

(async () => {
  const [course] = await service.getCourseProgress('learner-1');
  assert.equal(course.progressState, 'empty');
  assert.equal(course.progressPercentage, null);
  assert.equal(course.totalUnits, 0);
  assert.equal(course.completedUnits, 0);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_course_progress_batch_uses_bounded_queries_for_multiple_enrollments():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const courseIds = ['course-a', 'course-b', 'course-c'];
const calls = { unit: 0, material: 0, progress: 0 };
service.logger = { warn() {} };
service.prisma = {
  courseEnrollment: {
    findMany: async () => courseIds.map(courseId => ({
      userId: 'learner-1',
      courseId,
      course: {
        id: courseId,
        title: courseId,
        name: courseId,
        estimatedHours: 10,
        status: 'published',
      },
    })),
  },
  unit: {
    findMany: async ({ where }) => {
      calls.unit += 1;
      return where.courseId.in.map(courseId => ({
        id: `unit-${courseId}`,
        courseId,
        topics: [{ id: `topic-${courseId}`, isMandatory: true }],
      }));
    },
  },
  material: {
    findMany: async () => {
      calls.material += 1;
      return [];
    },
  },
  progress: {
    findMany: async ({ where, select }) => {
      calls.progress += 1;
      if (select.lastAccessedAt) return [];
      if (where.topicId?.not === null) {
        return where.courseId.in.map(courseId => ({
          courseId,
          topicId: `topic-${courseId}`,
          progressPercentage: 100,
          isCompleted: true,
          status: 'completed',
        }));
      }
      if (where.unitId?.not === null) return [];
      return [];
    },
  },
};
service.calculateCourseProgress = async () => {
  throw new Error('Per-course fallback should not be used for a successful batch.');
};

(async () => {
  const courses = await service.getCourseProgress('learner-1');
  assert.equal(courses.length, 3);
  assert.ok(courses.every(course => course.progressPercentage === 100));
  assert.deepEqual(calls, { unit: 1, material: 1, progress: 3 });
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

  controller.progressService.getCourseProgress = async () => [{
    courseId: 'course-empty',
    progressPercentage: null,
    progressState: 'empty',
    courseAvailabilityState: 'available',
    lastAccessedAtState: 'empty',
  }];
  const emptyCurriculum = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(emptyCurriculum.sectionStates.courses, 'available');
  assert.equal(emptyCurriculum.partialSections.includes('courses'), false);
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
    course: { id: 'short', title: 'Short course', estimatedHours: 10, status: 'published' } },
  { userId: 'learner-1', courseId: 'long', enrolledAt: new Date(),
    course: { id: 'long', title: 'Long course', estimatedHours: 30, status: 'published' } },
];
service.redisService = { get: async () => null, set: async () => {} };
service.logger = { log: () => {}, warn: () => {}, error: console.error };
service.prisma = {
  courseEnrollment: {
    findMany: async ({ where }) => enrollments.filter(
      enrollment => enrollment.course.status === where.course.is.status,
    ),
  },
  progress: { findMany: async () => [] },
};
service.calculateCourseProgress = async (_userId, courseId) => ({
  percentage: courseId === 'short' ? 50 : 100,
  totalUnits: 1,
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


def test_overall_progress_excludes_archived_and_unpublished_courses():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const enrollments = [
  { userId: 'learner-1', courseId: 'current', course: {
    id: 'current', title: 'Current', estimatedHours: 10, status: 'published',
  } },
  { userId: 'learner-1', courseId: 'archived', course: {
    id: 'archived', title: 'Archived', estimatedHours: 30, status: 'archived',
  } },
  { userId: 'learner-1', courseId: 'unpublished', course: {
    id: 'unpublished', title: 'Unpublished', estimatedHours: 20, status: 'draft',
  } },
];
let requestedCourseFilter;
let calculatedCourses = [];
service.redisService = { get: async () => null, set: async () => {} };
service.logger = { log() {}, warn() {}, error: console.error };
service.prisma = {
  courseEnrollment: {
    findMany: async ({ where }) => {
      requestedCourseFilter = where.course.is.status;
      return enrollments.filter(
        enrollment => enrollment.course.status === requestedCourseFilter,
      );
    },
  },
  progress: { findMany: async () => [] },
};
service.calculateCourseProgress = async (_userId, courseId) => {
  calculatedCourses.push(courseId);
  return { percentage: 50, completedUnits: 1, totalUnits: 2 };
};
service.calculateUserStats = async () => ({ totalCourses: 3 });

(async () => {
  const result = await service.getUserOverallProgress('learner-1');
  assert.equal(requestedCourseFilter, 'published');
  assert.deepEqual(calculatedCourses, ['current']);
  assert.equal(result.stats.totalCourses, 1);
  assert.equal(result.stats.averageCourseProgress, 50);
  assert.deepEqual(result.enrollments.map(enrollment => enrollment.courseId), ['current']);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_legacy_progress_aggregation_applies_course_filter_to_flashcards():
    source = (
        Path(__file__).resolve().parents[2]
        / "frontend"
        / "src"
        / "features"
        / "learning-management"
        / "services"
        / "progressService.ts"
    ).read_text(encoding="utf-8")
    assert "flashcardApi.getCardStats(userId, {" in source
    assert "courseId: filters.courseId" in source


def test_overall_progress_excludes_empty_courses_from_weighted_average():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const enrollments = [
  { userId: 'learner-1', courseId: 'measurable', course: {
    id: 'measurable', title: 'Measurable', estimatedHours: 10, status: 'published',
  } },
  { userId: 'learner-1', courseId: 'empty', course: {
    id: 'empty', title: 'Empty', estimatedHours: 30, status: 'published',
  } },
];
service.redisService = { get: async () => null, set: async () => {} };
service.logger = { log() {}, warn() {}, error: console.error };
service.prisma = {
  courseEnrollment: { findMany: async () => enrollments },
  progress: { findMany: async () => [] },
};
service.calculateCourseProgress = async (_userId, courseId) =>
  courseId === 'empty'
    ? { percentage: 0, completedUnits: 0, totalUnits: 0 }
    : { percentage: 50, completedUnits: 1, totalUnits: 2 };
service.calculateUserStats = async () => ({ totalCourses: 2 });

(async () => {
  const result = await service.getUserOverallProgress('learner-1');
  assert.equal(result.stats.totalCourses, 2);
  assert.equal(result.stats.averageCourseProgress, 50);
  assert.equal(result.enrollments[1].progressState, 'empty');
  assert.equal(result.enrollments[1].progressPercentage, null);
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
let aggregateWhere;
const countWheres = [];
const stats = async cards => {
  service.prisma = {
    userFlashcardProgress: {
      aggregate: async ({ where }) => {
        aggregateWhere = where;
        return {
          _count: { _all: cards.length },
          _avg: {
            easeFactor: cards.length
              ? cards.reduce((sum, card) => sum + card.easeFactor, 0) / cards.length
              : null,
            interval: cards.length
              ? cards.reduce((sum, card) => sum + card.interval, 0) / cards.length
              : null,
          },
        };
      },
      count: async ({ where }) => {
        countWheres.push(where);
        return cards.filter(card =>
          where.nextReview
            ? card.nextReview <= where.nextReview.lte
            : card.correctStreak >= where.correctStreak.gte &&
              card.interval >= where.interval.gte,
        ).length;
      },
    },
  };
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
  assert.equal(aggregateWhere.userId, 'learner-1');
  assert.ok(countWheres[countWheres.length - 2].nextReview.lte instanceof Date);
  assert.equal(countWheres[countWheres.length - 1].correctStreak.gte, 2);
  assert.equal(countWheres[countWheres.length - 1].interval.gte, 30);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_flashcard_deck_statistics_batch_scopes_in_one_database_query():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { FlashcardSchedulingService } =
  require('./src/modules/education/assessment/services/flashcard-scheduling.service.ts');
const service = Object.create(FlashcardSchedulingService.prototype);
let queryCount = 0;
service.prisma = {
  $queryRaw: async () => {
    queryCount++;
    return [{
      unitId: 'unit-1',
      totalCards: 3,
      dueToday: 1,
      mastered: 1,
      avgEaseFactor: 2.4,
      averageInterval: 12,
    }];
  },
};

(async () => {
  const result = await service.getDeckStats('learner-1', [
    { courseId: 'course-1', unitId: 'unit-1' },
    { courseId: 'course-1', unitId: 'unit-2' },
  ], 'topic-1');
  assert.equal(queryCount, 1);
  assert.deepEqual(result, [
    {
      courseId: 'course-1',
      unitId: 'unit-1',
      stats: {
        totalCards: 3,
        dueToday: 1,
        mastered: 1,
        notMastered: 2,
        avgEaseFactor: 2.4,
        total: 3,
        due: 1,
        upcoming: 2,
        averageInterval: 12,
      },
    },
    {
      courseId: 'course-1',
      unitId: 'unit-2',
      stats: {
        totalCards: 0,
        dueToday: 0,
        mastered: 0,
        notMastered: 0,
        avgEaseFactor: null,
        total: 0,
        due: 0,
        upcoming: 0,
        averageInterval: null,
      },
    },
  ]);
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
  service.logger = { warn: () => {} };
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


def test_study_deadlines_include_study_events_and_deduplicate_only_linked_sources():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { StudyService } =
  require('./src/modules/education/courses/services/study.service.ts');
const service = Object.create(StudyService.prototype);
service.prisma = {
  deadline: {
    findMany: async () => [{
      id: 'deadline-1',
      sourceKey: 'shared-deadline-source',
      title: 'Assignment',
      dueDate: new Date('2099-01-01T10:00:00.000Z'),
      metadata: { type: 'assignment' },
      courseId: 'course-1',
      course: { title: 'Course' },
      priority: 'high',
    }],
  },
  learningGoal: {
    findMany: async () => [{
      id: 'goal-1',
      title: 'Goal',
      targetDate: new Date('2099-01-02T10:00:00.000Z'),
      courseId: 'course-1',
      course: { title: 'Course' },
      priority: 1,
    }],
  },
  scheduleEvent: {
    findMany: async () => [
      {
        id: 'linked-goal',
        title: 'Goal',
        date: new Date('2099-01-02T10:00:00.000Z'),
        type: 'goal',
        goalId: 'goal-1',
        metadata: null,
        courseId: 'course-1',
        priority: 1,
      },
      {
        id: 'linked-deadline',
        title: 'Duplicate assignment',
        date: new Date('2099-01-01T10:00:00.000Z'),
        type: 'assignment',
        goalId: null,
        metadata: { deadlineId: 'deadline-1' },
        courseId: 'course-1',
        priority: 1,
      },
      {
        id: 'shared-source',
        title: 'Duplicate source',
        date: new Date('2099-01-01T10:00:00.000Z'),
        type: 'assignment',
        sourceKey: 'shared-deadline-source',
        goalId: null,
        metadata: null,
        courseId: 'course-1',
        priority: 1,
      },
      {
        id: 'study-event',
        title: 'Study session',
        date: new Date('2099-01-03T10:00:00.000Z'),
        type: 'study',
        goalId: null,
        metadata: { studySessionId: 'session-1', source: 'planner' },
        courseId: 'course-1',
        priority: 2,
      },
      {
        id: 'unlinked-similar-goal',
        title: 'Goal',
        date: new Date('2099-01-02T10:00:00.000Z'),
        type: 'goal',
        goalId: null,
        metadata: null,
        courseId: 'course-1',
        priority: 1,
      },
    ],
  },
};

(async () => {
  const deadlines = await service.getDeadlines('learner-1');
  assert.deepEqual(
    deadlines.map(deadline => deadline.id).sort(),
    ['deadline-1', 'goal-1', 'study-event', 'unlinked-similar-goal'],
  );
  assert.equal(deadlines.find(deadline => deadline.id === 'study-event').type, 'study');
  assert.deepEqual(
    deadlines.find(deadline => deadline.id === 'study-event').metadata,
    { studySessionId: 'session-1', source: 'planner' },
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_activity_context_is_batched_and_derived_from_canonical_relations():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const service = Object.create(ProgressService.prototype);
const activity = (id, type, details) => ({
  id, userId: 'learner-1', type, details, createdAt: new Date('2026-12-01T10:00:00Z'),
});
const activities = [
  activity('study-activity', 'STUDY_SESSION', { studySessionId: 'session-1' }),
  activity('quiz-activity', 'QUIZ_ATTEMPT', { quizAttemptId: 'attempt-1' }),
  activity('flashcard-activity', 'FLASHCARD_REVIEW', {
    sourceId: 'flashcard-result-1', flashcardId: 'flashcard-1',
  }),
  activity('path-activity', 'LEARNING', { moduleId: 'module-1' }),
  activity('direct-context-activity', 'LEARNING', {
    sourceType: 'material_read',
    courseId: 'course-direct',
  }),
  activity('sync-context-activity', 'LEARNING', {
    sourceType: 'progress_sync',
    courseId: 'course-sync',
  }),
  activity('untrusted-context-activity', 'LEARNING', {
    courseId: 'unverified-course-id',
  }),
];
let studySessionCalls = 0;
let quizAttemptCalls = 0;
let flashcardResultCalls = 0;
service.prisma = {
  userActivity: { findMany: async ({ where }) => {
    assert.deepEqual(where, { userId: 'learner-1' });
    return activities;
  } },
  studySession: { findMany: async ({ where }) => {
    studySessionCalls += 1;
    assert.deepEqual(where, { userId: 'learner-1', id: { in: ['session-1'] } });
    return [{
      id: 'session-1', topicId: 'topic-study', materialId: null,
      topic: { id: 'topic-study', unitId: 'unit-study', unit: { courseId: 'course-study' } },
      material: null,
    }];
  } },
  quizAttempt: { findMany: async ({ where }) => {
    quizAttemptCalls += 1;
    assert.equal(where.userId, 'learner-1');
    return [{
      id: 'attempt-1', quizId: 'quiz-1',
      quiz: {
        id: 'quiz-1', unitId: 'unit-quiz', topicId: null,
        unit: { id: 'unit-quiz', courseId: 'course-quiz' }, topic: null,
      },
    }];
  } },
  flashcardResult: { findMany: async ({ where }) => {
    flashcardResultCalls += 1;
    assert.equal(where.userId, 'learner-1');
    return [{
      id: 'flashcard-result-1', flashcardId: 'flashcard-1',
      flashcard: { id: 'flashcard-1', question: {
        courseId: null, unitId: null,
        topicLinks: [{
          topic: { id: 'topic-card', unitId: 'unit-card', unit: { courseId: 'course-card' } },
        }],
      } },
    }];
  } },
  flashcard: { findMany: async () => [] },
  material: { findMany: async () => [] },
  topic: { findMany: async () => [] },
  unit: { findMany: async () => [] },
  quiz: { findMany: async () => [] },
  learningPathModule: { findMany: async () => [{
    id: 'module-1', courseId: 'course-path', unitId: null, quizId: null,
    unit: null, quiz: null,
  }] },
};

(async () => {
  const attributed = await service.getUserActivities('learner-1');
  assert.deepEqual(
    attributed.map(row => [row.id, row.courseId]),
    [
      ['study-activity', 'course-study'],
      ['quiz-activity', 'course-quiz'],
      ['flashcard-activity', 'course-card'],
      ['path-activity', 'course-path'],
      ['direct-context-activity', 'course-direct'],
      ['sync-context-activity', 'course-sync'],
      ['untrusted-context-activity', undefined],
    ],
  );
  assert.equal(studySessionCalls, 1);
  assert.equal(quizAttemptCalls, 1);
  assert.equal(flashcardResultCalls, 1);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_course_activity_filter_scans_recent_pages_and_reports_bounded_partial():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressService } =
  require('./src/modules/education/courses/services/progress.service.ts');
const makeActivity = (id, courseId) => ({
  id, userId: 'learner-1', type: 'LEARNING',
  details: { sourceType: 'material_read', courseId },
  createdAt: new Date('2026-12-01T10:00:00Z'),
});
const service = Object.create(ProgressService.prototype);
const pages = [
  Array.from({ length: 100 }, (_, index) => makeActivity(`first-${index}`, 'other')),
  [makeActivity('match-1', 'course-target'), makeActivity('match-2', 'course-target')],
];
const queries = [];
service.prisma = {
  userActivity: { findMany: async args => {
    queries.push(args);
    return args.cursor ? pages[1] : pages[0];
  } },
};

(async () => {
  const filtered = await service.getUserActivitiesForCourse('learner-1', 'course-target');
  assert.deepEqual(filtered.activities.map(row => row.id), ['match-1', 'match-2']);
  assert.equal(filtered.isPartial, false);
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[1].cursor, { id: 'first-99' });
  assert.equal(queries[1].skip, 1);

  const bounded = Object.create(ProgressService.prototype);
  let pageCount = 0;
  bounded.prisma = {
    userActivity: { findMany: async ({ take }) => {
      pageCount += 1;
      return Array.from({ length: take }, (_, index) =>
        makeActivity(`page-${pageCount}-${index}`, 'other'),
      );
    } },
  };
  const incomplete = await bounded.getUserActivitiesForCourse('learner-1', 'course-target');
  assert.equal(pageCount, 5);
  assert.deepEqual(incomplete.activities, []);
  assert.equal(incomplete.isPartial, true);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_dashboard_marks_malformed_weekly_study_time_partial_or_unavailable():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressController } =
  require('./src/modules/education/courses/controllers/progress.controller.ts');
const controller = Object.create(ProgressController.prototype);
const makeWeek = () => Array.from({ length: 7 }, (_, index) => ({
  date: new Date(Date.UTC(2026, 11, 29 + index)).toISOString().slice(0, 10),
  minutes: 0,
}));
controller.progressService = {
  getUserOverallProgress: async () => ({ stats: {
    totalCourses: 1, totalStudyTime: 0, weeklyStudyTime: makeWeek(),
  } }),
  getCourseProgress: async () => [],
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
  const valid = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(valid.sectionStates.weeklyStudyTime, 'empty');
  assert.equal(valid.weeklyStudyTime.length, 7);

  const malformedWeek = makeWeek();
  malformedWeek.push({ ...malformedWeek[0], minutes: 30 });
  controller.progressService.getUserOverallProgress = async () => ({
    stats: { totalCourses: 1, totalStudyTime: 0, weeklyStudyTime: malformedWeek },
  });
  const partial = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(partial.sectionStates.weeklyStudyTime, 'partial');
  assert.equal(partial.weeklyStudyTime.length, 6);
  assert.ok(partial.partialSections.includes('weeklyStudyTime'));

  controller.progressService.getUserOverallProgress = async () => ({
    stats: { totalCourses: 1, totalStudyTime: 0, weeklyStudyTime: [{ date: 'invalid', minutes: -1 }] },
  });
  const unavailable = await controller.getDashboardData('me', { id: 'learner-1' });
  assert.equal(unavailable.sectionStates.weeklyStudyTime, 'unavailable');
  assert.equal(unavailable.weeklyStudyTime, null);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_dashboard_uses_course_attributed_activities_and_exposes_scan_limit():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ProgressController } =
  require('./src/modules/education/courses/controllers/progress.controller.ts');
const controller = Object.create(ProgressController.prototype);
let requestedCourseId;
controller.progressService = {
  getUserOverallProgress: async () => ({ stats: {
    totalCourses: 1, totalStudyTime: 0, weeklyStudyTime: Array.from({ length: 7 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 11, 29 + index)).toISOString().slice(0, 10),
      minutes: 0,
    })),
  } }),
  getCourseProgress: async () => [],
  getAssessmentTrends: async () => [],
  getEnrolledUnitsDashboard: async () => [],
  getUserActivities: async () => { throw new Error('Unfiltered activity query should not run.'); },
  getUserActivitiesForCourse: async (_userId, courseId) => {
    requestedCourseId = courseId;
    return { activities: [], isPartial: true };
  },
  getPeerComparison: async () => null,
  getUserStreaks: async () => ({ currentStreak: 0, lastActivityDate: null }),
  getUserAchievements: async () => [],
};
controller.studyService = {
  getDeadlines: async () => [],
  getDueReviews: async () => [],
};

(async () => {
  const response = await controller.getDashboardData(
    'me',
    { id: 'learner-1' },
    undefined,
    'course-1',
  );
  assert.equal(requestedCourseId, 'course-1');
  assert.equal(response.sectionStates.activities, 'partial');
  assert.ok(response.partialSections.includes('activities'));
  assert.deepEqual(response.activities, []);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_progress_dashboard_view_model_derives_course_scoped_states_and_metrics():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const pathApi = require('node:path');
const { createProgressDashboardViewModel } = require(pathApi.resolve(
  process.cwd(),
  '../frontend/src/features/learning-management/hooks/progressDashboardViewModel.ts',
));
const progressData = {
  overallProgress: 70,
  sectionStates: { courses: 'available', mastery: 'available' },
  courseProgress: [
    { id: 'course-1', title: 'Course 1', progressPercentage: 70,
      progressState: 'available', courseAvailabilityState: 'available',
      estimatedHours: 10, completedTopics: 2, totalTopics: 4 },
    { id: 'course-2', title: 'Course 2', progressPercentage: 30,
      progressState: 'available', courseAvailabilityState: 'available',
      estimatedHours: 20, completedTopics: 1, totalTopics: 2 },
  ],
  masteryTopics: [{
    topicId: 'topic-2', topicName: 'Topic 2', courseId: 'course-2',
    courseName: 'Course 2', unitId: 'unit-2', unitName: 'Unit 2',
    pKnown: 0.4, evidenceCount: 1, evidenceSufficiency: 'not_calibrated',
    lastStateUpdatedAt: '2026-12-01T10:00:00Z', freshness: 'current',
  }],
  recentActivities: [
    { id: 'activity-1', type: 'LEARNING', title: 'One', date: '', courseId: 'course-1' },
    { id: 'activity-2', type: 'LEARNING', title: 'Two', date: '', courseId: 'course-2' },
  ],
  performanceTrends: [
    { month: 'Nov', score: 60, scoreCount: 2 },
    { month: 'Dec', score: 90, scoreCount: 1 },
    { month: 'Jan', score: 100, scoreCount: 0 },
  ],
};

const scoped = createProgressDashboardViewModel(progressData, 'course-1');
assert.equal(scoped.visibleMasteryTopics.length, 0);
assert.equal(scoped.masteryState, 'empty');
assert.deepEqual(scoped.visibleActivities.map(row => row.id), ['activity-1']);
assert.equal(scoped.assessmentSampleCount, 3);
assert.equal(scoped.assessmentAverage, 70);
assert.equal(scoped.topicCoverageValue, '2/4');

const switchedCourse = createProgressDashboardViewModel(progressData, 'course-2');
assert.deepEqual(
  switchedCourse.visibleMasteryTopics.map(topic => topic.topicId),
  ['topic-2'],
);
assert.equal(switchedCourse.masteryState, 'available');
assert.deepEqual(switchedCourse.visibleActivities.map(row => row.id), ['activity-2']);

progressData.sectionStates.mastery = 'partial';
assert.equal(
  createProgressDashboardViewModel(progressData, 'course-1').masteryState,
  'partial',
);
progressData.sectionStates.mastery = 'unavailable';
assert.equal(
  createProgressDashboardViewModel(progressData, 'course-1').masteryState,
  'unavailable',
);

const historical = createProgressDashboardViewModel({
  overallProgress: null,
  sectionStates: { courses: 'available' },
  courseProgress: [{
    id: 'archived', title: 'Archived', progressPercentage: null,
    progressState: 'unavailable', courseAvailabilityState: 'archived',
    estimatedHours: null, completedTopics: null, totalTopics: null,
  }],
}, '');
assert.equal(historical.noCurrentCourses, true);
assert.equal(historical.topicCoverageValue, 'No current courses');
"""
    )
