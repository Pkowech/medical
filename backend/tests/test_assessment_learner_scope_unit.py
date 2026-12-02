from ts_runtime import run_typescript


def test_generic_quiz_catalog_and_unit_history_exclude_topic_and_paper_assessments():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuizManagementService } =
  require('./src/modules/education/assessment/services/quiz-management.service.ts');
const { QuizAttemptService } =
  require('./src/modules/education/assessment/services/quiz-attempt.service.ts');

(async () => {
  let catalogQuery;
  const catalog = Object.create(QuizManagementService.prototype);
  catalog.prisma = {
    quiz: {
      findMany: async query => { catalogQuery = query; return []; },
      count: async () => 0,
    },
  };
  let catalogCacheKey;
  catalog.redisService = {
    get: async key => { catalogCacheKey = key; return null; },
    set: async () => undefined,
  };
  catalog.logger = { log: () => undefined, warn: () => undefined };
  await catalog.findMany({}, { unitId: 'unit-1' });
  assert.equal(catalogQuery.where.topicPracticeForId, null);
  assert.deepEqual(catalogQuery.where.OR, [
    { examPaper: null },
    { examPaper: { is: { status: 'published' } } },
  ]);
  assert.ok(catalogCacheKey.startsWith('quizzes:v2:'));

  let historyQuery;
  let historyCacheKey;
  const history = Object.create(QuizAttemptService.prototype);
  history.prisma = {
    quizAttempt: { findMany: async query => { historyQuery = query; return []; } },
  };
  history.redisService = {
    get: async key => { historyCacheKey = key; return null; },
    set: async () => undefined,
  };
  history.logger = { warn: () => undefined };
  await history.getUserQuizResults('learner-1', 'unit-1');
  assert.deepEqual(historyQuery.where.quiz, {
    unitId: 'unit-1',
    topicPracticeForId: null,
    examPaper: { is: null },
  });
  assert.equal(historyCacheKey, 'quiz:results:v3:learner-1:unit-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_topic_quiz_cannot_start_as_a_standalone_assessment():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { NotFoundException } = require('@nestjs/common');
const { QuizAttemptService } =
  require('./src/modules/education/assessment/services/quiz-attempt.service.ts');
let directQuizQuery;
const service = Object.create(QuizAttemptService.prototype);
service.prisma = {
  quizAttempt: { findUnique: async () => null },
  quiz: {
    findFirst: async query => {
      directQuizQuery ??= query;
      return null;
    },
  },
  unit: { findUnique: async () => null },
};
service.quizService = { getPublicQuestionWhere: () => ({}) };

(async () => {
  await assert.rejects(
    service.startQuizAttempt(
      'learner-1',
      'topic-practice-quiz',
      '00000000-0000-4000-8000-000000000001',
    ),
    error => error instanceof NotFoundException,
  );
  assert.equal(directQuizQuery.where.topicPracticeForId, null);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_past_paper_duration_is_carried_into_the_timed_attempt():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { QuizAttemptService } =
  require('./src/modules/education/assessment/services/quiz-attempt.service.ts');
const service = Object.create(QuizAttemptService.prototype);
const startedAt = new Date('2026-12-01T10:00:00.000Z');
const result = service.toQuizAttemptStart(
  {
    id: 'attempt-1',
    userId: 'learner-1',
    startedAt,
    completedAt: null,
    answers: [],
    questionSnapshot: null,
  },
  {
    id: 'paper-quiz',
    unitId: 'unit-1',
    timeLimit: 90,
    showResults: true,
    topicPracticeForId: null,
  },
  'learner-1',
  'paper-quiz',
);

assert.equal(result.timeLimit, 90);
assert.equal(result.expiresAt.toISOString(), '2026-12-01T11:30:00.000Z');
"""
    )


def test_learning_path_progress_does_not_initialize_disabled_case_modules():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningPathProgressService } =
  require('./src/modules/education/courses/services/learning-path-progress.service.ts');
const service = Object.create(LearningPathProgressService.prototype);
const result = service.createProgressStructure([
  {
    id: 'phase-1',
    title: 'Phase 1',
    modules: [
      { id: 'course-module', type: 'course', isRequired: true },
      { id: 'case-module', type: 'clinical_case', isRequired: true },
    ],
  },
  {
    id: 'phase-2',
    title: 'Cases only',
    modules: [{ id: 'case-only', type: 'clinicalCase', isRequired: true }],
  },
]);

assert.deepEqual(result.phaseProgress.map(phase => phase.phaseId), ['phase-1']);
assert.deepEqual(result.moduleProgress.map(module => module.moduleId), ['course-module']);
"""
    )
