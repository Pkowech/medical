from ts_runtime import run_typescript


def test_course_assessment_and_case_events_update_goals_idempotently():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { GoalCategory, ProgressStatus } = require('@prisma/client');
const { LearningPathIntegrationService } =
  require('./src/modules/education/courses/services/learning-path-integration.service.ts');
const makeGoal = (id, category, extra = {}) => ({
  id, category, courseId: 'course-1', topicId: 'topic-1',
  status: ProgressStatus.inProgress,
  metadata: {
    progressTracking: { autoTracking: true },
    targetCriteria: { targetValue: 100, currentValue: 30 },
  },
  ...extra,
});
const calls = [];
const service = Object.create(LearningPathIntegrationService.prototype);
service.logger = { error() {}, debug() {} };
service.eventEmitter = { emit() {} };
service.prisma = {
  learningGoal: { findMany: async () => [] },
  quiz: { findUnique: async () => ({
    topicId: 'topic-1', unit: { courseId: 'course-1' },
    topic: { id: 'topic-1', unit: { courseId: 'course-1' } },
  }) },
  clinicalCase: { findUnique: async () => ({
    courseId: 'course-1', metadata: { topicId: 'topic-1' },
  }) },
};
service.goalsService = {
  addProgressEntry: async (goalId, userId, data) => {
    calls.push({ goalId, userId, ...data });
  },
};

(async () => {
  service.prisma.learningGoal.findMany = async () => [
    makeGoal('course-goal', GoalCategory.course_completion),
    makeGoal('time-goal', GoalCategory.study_time),
  ];
  await service.updateGoalsFromCourseProgress('user-1', 'course-1', {
    progressPercentage: 40, timeSpentMinutes: 15, sourceId: 'progress-event-1',
  });
  assert.deepEqual(
    calls.map(({ goalId, progressValue, idempotencyKey }) =>
      ({ goalId, progressValue, idempotencyKey })),
    [
      { goalId: 'course-goal', progressValue: 40,
        idempotencyKey: 'goal:course-goal:course:progress-event-1' },
      { goalId: 'time-goal', progressValue: 45,
        idempotencyKey: 'goal:time-goal:course:progress-event-1' },
    ],
  );

  calls.length = 0;
  service.prisma.learningGoal.findMany = async () => [
    makeGoal('assessment-goal', GoalCategory.assessment_score),
  ];
  await service.updateGoalsFromAssessmentResults('user-1', 'quiz-1', {
    score: 88, passed: true, sourceId: 'attempt-1',
  });
  assert.equal(calls[0].progressValue, 88);
  assert.equal(calls[0].idempotencyKey,
    'goal:assessment-goal:assessment:attempt-1');

  calls.length = 0;
  service.prisma.learningGoal.findMany = async () => [
    makeGoal('case-goal', GoalCategory.clinical_cases),
  ];
  await service.updateGoalsFromClinicalCaseCompletion('user-1', 'case-1', {
    completed: true, sourceId: 'case-attempt:attempt-1',
  });
  assert.equal(calls[0].progressValue, 31);
  assert.equal(calls[0].idempotencyKey,
    'goal:case-goal:case:case-attempt:attempt-1');

  service.goalsService.addProgressEntry = async () => {
    throw new Error('database unavailable');
  };
  service.prisma.learningGoal.findMany = async () => [
    makeGoal('course-goal', GoalCategory.course_completion),
  ];
  await assert.rejects(
    service.updateGoalsFromCourseProgress('user-1', 'course-1', {
      progressPercentage: 41, sourceId: 'progress-event-2',
    }),
    /Failed to update 1 course goal/,
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_scheduled_study_goal_progress_uses_session_idempotency_key():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { GoalCategory } = require('@prisma/client');
const { StudyService } =
  require('./src/modules/education/courses/services/study.service.ts');
const service = Object.create(StudyService.prototype);
let progressEntry;
service.prisma = {
  scheduleEvent: {
    findFirst: async () => ({ id: 'event-1', goalId: 'goal-1' }),
    update: async () => ({}),
  },
  learningGoal: {
    findFirst: async () => ({
      id: 'goal-1', category: GoalCategory.study_time,
      metadata: { targetCriteria: { currentValue: 25, targetValue: 120 } },
    }),
  },
};
service.learningGoalsService = {
  addProgressEntry: async (_goalId, _userId, data) => { progressEntry = data; },
};

(async () => {
  await service.syncScheduledStudySession(
    'user-1',
    { id: 'session-1', metadata: { scheduledEventId: 'event-1' } },
    { id: 'session-1' },
    'course-1',
    20,
    true,
  );
  assert.equal(progressEntry.progressValue, 45);
  assert.equal(progressEntry.idempotencyKey,
    'goal:goal-1:study-session:session-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_study_session_outbox_retries_goal_progress_with_stable_key():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { GoalCategory } = require('@prisma/client');
const { LearningPathIntegrationService } =
  require('./src/modules/education/courses/services/learning-path-integration.service.ts');
const { LearningPathEventsService } =
  require('./src/modules/education/courses/services/learning-path-events.service.ts');
const integration = Object.create(LearningPathIntegrationService.prototype);
let entry;
integration.prisma = {
  learningGoal: { findFirst: async () => ({
    id: 'goal-1', category: GoalCategory.study_time,
    metadata: {
      progressTracking: { autoTracking: true },
      targetCriteria: { currentValue: 25, targetValue: 120 },
    },
  }) },
};
integration.goalsService = {
  addProgressEntry: async (_goalId, _userId, data) => { entry = data; },
};
const events = Object.create(LearningPathEventsService.prototype);
events.logger = { log() {}, error() {} };
events.integrationService = integration;

(async () => {
  await events.handleStudySession({
    userId: 'user-1',
    sessionData: {
      studySessionId: 'session-1', goalId: 'goal-1', durationMinutes: 20,
      materialsCovered: [], coursesCovered: [], assessmentsCompleted: [],
      clinicalCasesCompleted: [],
    },
  });
  assert.equal(entry.progressValue, 45);
  assert.equal(entry.idempotencyKey,
    'goal:goal-1:study-session:session-1');
  assert.equal(entry.metadata.studySessionId, 'session-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_competency_threshold_does_not_mark_history_completed_without_evidence():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { GoalLifecycleStatus, ProgressEntryType, ProgressStatus } =
  require('@prisma/client');
const { LearningGoalsService } =
  require('./src/modules/education/courses/services/learning-goals.service.ts');
const service = Object.create(LearningGoalsService.prototype);
const goal = {
  id: 'goal-1', userId: 'user-1', status: ProgressStatus.inProgress,
  lifecycleStatus: GoalLifecycleStatus.active, completedAt: null,
  metadata: {
    goalPurpose: 'competency',
    progressTracking: { autoTracking: true },
    targetCriteria: { targetValue: 1, currentValue: 0 },
  },
};
const history = new Map();
let updatedGoal;
service.findOne = async () => goal;
service.prisma = {
  learningGoalProgress: {
    findUnique: async ({ where }) => history.get(where.idempotencyKey) ?? null,
    create: async ({ data }) => {
      const row = { id: 'history-1', ...data };
      history.set(data.idempotencyKey, row);
      return row;
    },
  },
  learningGoal: {
    update: async ({ data }) => { updatedGoal = data; Object.assign(goal, data); return goal; },
  },
};
service.eventEmitter = { emit() {} };
service.notificationsService = { create: async () => {} };
service.checkMilestoneAchievements = () => {};
service.updateStreak = async () => {};
service.invalidateGoalAnalytics = async () => {};

(async () => {
  const first = await service.addProgressEntry('goal-1', 'user-1', {
    entryType: ProgressEntryType.automatic,
    progressValue: 1,
    idempotencyKey: 'goal:goal-1:case-attempt:attempt-1',
  });
  const replay = await service.addProgressEntry('goal-1', 'user-1', {
    entryType: ProgressEntryType.automatic,
    progressValue: 1,
    idempotencyKey: 'goal:goal-1:case-attempt:attempt-1',
  });
  assert.equal(replay, first);
  assert.equal(history.size, 1);
  assert.equal(first.status, ProgressStatus.inProgress);
  assert.equal(first.completedAt, null);
  assert.equal(updatedGoal.status, ProgressStatus.inProgress);
  assert.equal(updatedGoal.completedAt, undefined);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_quiz_completion_emits_stable_attempt_id_for_goal_deduplication():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AssessmentProgressService } =
  require('./src/modules/education/assessment/services/assessment-progress.service.ts');
const service = Object.create(AssessmentProgressService.prototype);
const completedAt = new Date('2026-12-01T12:00:00Z');
let event;
let outboxRecord;
service.logger = { error() {}, log() {} };
service.prisma = {
  quiz: { findUnique: async () => ({
    id: 'quiz-1', topicId: 'topic-1', showResults: true,
    unitId: 'unit-1', unit: { courseId: 'course-1' },
  }) },
  quizAttempt: { findMany: async () => [
    { id: 'attempt-latest', startedAt: completedAt, completedAt,
      timeTaken: 90, percentage: 84, isPassed: true },
    { id: 'attempt-old', startedAt: new Date('2026-11-01T12:00:00Z'),
      completedAt: new Date('2026-11-01T12:30:00Z'), timeTaken: 120,
      percentage: 72, isPassed: false },
  ] },
  assessmentProgress: { upsert: async ({ create }) => ({
    ...create, lastAttemptedAt: completedAt,
  }) },
  $transaction: async callback => callback({
    applicationOutboxEvent: {
      upsert: async args => { outboxRecord = args; return {}; },
    },
  }),
};
service.redisService = { set: async () => {}, del: async () => {} };

(async () => {
  await service.updateProgress('user-1', 'quiz-1');
  assert.equal(outboxRecord.create.eventType, 'assessment.completed');
  assert.equal(outboxRecord.create.dedupeKey,
    'assessment.completed:attempt-latest');
  event = outboxRecord.create.payload;
  assert.equal(event.attemptData.sourceId, 'attempt-latest');
  assert.equal(event.attemptData.score, 84);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_clinical_case_completion_and_outbox_are_atomic_and_deduplicated():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ClinicalCasesService } =
  require('./src/modules/education/courses/services/clinical-cases.service.ts');
const service = Object.create(ClinicalCasesService.prototype);
let outboxRecord;
service.logger = { log() {}, error() {} };
service.generateFeedback = async () => ({ summary: 'done' });
service.generateAnalytics = () => ({ score: 90 });
service.prisma = {
  caseAttempt: { findFirst: async () => ({
    id: 'attempt-1', userId: 'user-1', clinicalCaseId: 'case-1',
    status: 'inProgress', score: 9, percentage: 90,
  }) },
  $transaction: async callback => callback({
    caseAttempt: { update: async () => ({
      id: 'attempt-1', score: 9, percentage: 90,
    }) },
    applicationOutboxEvent: {
      upsert: async args => { outboxRecord = args; return {}; },
    },
  }),
};

(async () => {
  await service.completeAttempt('attempt-1', 'user-1');
  assert.equal(outboxRecord.create.eventType, 'clinical-case.completed');
  assert.equal(outboxRecord.create.dedupeKey,
    'clinical-case.completed:attempt-1');
  assert.equal(outboxRecord.create.payload.attemptData.sourceId,
    'case-attempt:attempt-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_assessment_and_case_event_handlers_propagate_sync_failures():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningPathEventsService } =
  require('./src/modules/education/courses/services/learning-path-events.service.ts');
const service = Object.create(LearningPathEventsService.prototype);
service.logger = { log() {}, error() {} };
service.integrationService = {
  syncAssessmentResults: async () => { throw new Error('assessment unavailable'); },
  syncClinicalCaseCompletion: async () => { throw new Error('case unavailable'); },
};

(async () => {
  await assert.rejects(
    service.handleAssessmentCompleted({
      userId: 'user-1', assessmentId: 'quiz-1', attemptData: { sourceId: 'attempt-1' },
    }),
    /assessment unavailable/,
  );
  await assert.rejects(
    service.handleClinicalCaseCompleted({
      userId: 'user-1', caseId: 'case-1', attemptData: { sourceId: 'attempt-1' },
    }),
    /case unavailable/,
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_adaptive_cat_finalization_writes_assessment_completion_outbox():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AssessmentAnalyticsService } =
  require('./src/modules/ai-analytics/services/assessment-analytics.service.ts');
const service = Object.create(AssessmentAnalyticsService.prototype);
const session = {
  sessionId: 'attempt-cat-1', userId: 'user-1', questions: [{ id: 'q-1' }],
  responses: [{ questionId: 'q-1', isCorrect: true, responseTime: 90 }],
  currentQuestionIndex: 1, userAbility: 0.8, confidenceInterval: 0.1,
  targetPrecision: 0.2, isComplete: true, finalScore: 100, recommendations: [],
};
let outboxRecord;
service.logger = { warn() {}, log() {}, error() {} };
service.redisService = { del: async () => {} };
service.prisma = {
  $transaction: async callback => callback({
    quizAttempt: {
      findFirst: async () => ({ id: 'attempt-cat-1', quizId: 'quiz-1',
        completedAt: null, adaptiveState: session,
        quiz: { topicId: 'topic-1', unit: { courseId: 'course-1' } } }),
      update: async () => ({}),
    },
    quiz: { update: async () => ({}) },
    userActivity: { createMany: async () => ({ count: 1 }) },
    applicationOutboxEvent: { upsert: async args => { outboxRecord = args; } },
  }),
};

(async () => {
  await service.finalizeSession(session);
  assert.equal(outboxRecord.create.eventType, 'assessment.completed');
  assert.equal(outboxRecord.create.dedupeKey,
    'assessment.completed:attempt-cat-1');
  assert.equal(outboxRecord.create.payload.courseId, 'course-1');
  assert.equal(outboxRecord.create.payload.topicId, 'topic-1');
  assert.equal(outboxRecord.create.payload.attemptData.sourceId, 'attempt-cat-1');
  assert.equal(outboxRecord.create.payload.attemptData.score, 100);
  assert.equal(outboxRecord.create.payload.attemptData.timeSpentMinutes, 2);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
