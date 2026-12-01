from ts_runtime import run_typescript


def test_learning_path_queries_hide_unpublished_paths_from_other_users():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningPathsController } =
  require('./src/modules/education/courses/controllers/learning-paths.controller.ts');
const { LearningPathsService } =
  require('./src/modules/education/courses/services/learning-paths.service.ts');
const service = Object.create(LearningPathsService.prototype);
const draft = {
  id: 'draft-path',
  status: 'draft',
  createdBy: 'owner-1',
  phases: [],
  milestones: [],
};
let listQuery;
service.prisma = {
  learningPath: {
    findUnique: async () => draft,
    findMany: async query => {
      listQuery = query;
      return [];
    },
  },
};

(async () => {
  await assert.rejects(service.findOne('draft-path', 'other-user'), /not found/i);
  const ownerPath = await service.findOne('draft-path', 'owner-1');
  assert.equal(ownerPath.id, 'draft-path');

  await service.findAll({}, 'other-user');
  assert.deepEqual(listQuery.where.AND[1].OR, [
    { status: 'published' },
    { createdBy: 'other-user' },
  ]);
  await service.findAll({});
  assert.deepEqual(listQuery.where.AND[1], { status: 'published' });

  const controller = Object.create(LearningPathsController.prototype);
  let integrityCalled = false;
  controller.learningPathsService = {
    findOne: async () => {
      throw new Error('Learning path not found');
    },
    checkPathIntegrity: async () => {
      integrityCalled = true;
    },
  };
  await assert.rejects(
    controller.checkIntegrity('draft-path', { user: { id: 'other-user' } }),
    /Learning path not found/,
  );
  assert.equal(integrityCalled, false);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_reducing_completed_goal_progress_reopens_goal_and_clears_completion():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningGoalsService } =
  require('./src/modules/education/courses/services/learning-goals.service.ts');

const service = Object.create(LearningGoalsService.prototype);
const goal = {
  id: 'goal-1',
  userId: 'user-1',
  status: 'completed',
  progress: 100,
  completedAt: new Date(),
  metadata: {
    progressTracking: { autoTracking: true, manualUpdates: true },
    targetCriteria: { type: 'numeric', targetValue: 100 },
  },
};
let updatedGoal;
service.prisma = {
  learningGoal: {
    findFirst: async () => goal,
    update: async ({ data }) => {
      updatedGoal = data;
      return { ...goal, ...data };
    },
  },
  learningGoalProgress: {
    create: async ({ data }) => data,
  },
};
service.eventEmitter = { emit: () => {} };
service.checkMilestoneAchievements = () => {};
service.updateStreak = async () => {};

(async () => {
  await service.update('goal-1', { progressPercentage: 40 }, 'user-1');
  assert.equal(updatedGoal.progress, 40);
  assert.equal(updatedGoal.status, 'inProgress');
  assert.equal(updatedGoal.completedAt, null);

  await service.addProgressEntry('goal-1', 'user-1', {
    entryType: 'automatic',
    progressValue: 25,
  });
  assert.equal(updatedGoal.progress, 25);
  assert.equal(updatedGoal.status, 'inProgress');
  assert.equal(updatedGoal.completedAt, null);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_goal_priority_and_active_status_contract():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningGoalsService } =
  require('./src/modules/education/courses/services/learning-goals.service.ts');

const service = Object.create(LearningGoalsService.prototype);
assert.deepEqual(
  ['low', 'medium', 'high', 'critical'].map(value =>
    service.mapPriorityToNumber(value),
  ),
  [1, 2, 3, 4],
);
assert.equal(service.isActiveGoalStatus('inProgress'), true);
assert.equal(service.isActiveGoalStatus('active'), true);
assert.equal(service.isActiveGoalStatus('completed'), false);
"""
    )


def test_learning_path_type_persistence_contract():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningPathsService } =
  require('./src/modules/education/courses/services/learning-paths.service.ts');

const service = Object.create(LearningPathsService.prototype);
service.validateUser = async () => {};
service.validatePathStructure = () => {};
service.syncRelationalPhases = async () => {};
service.eventEmitter = { emit: () => {} };

const createdData = [];
service.prisma = {
  $transaction: async callback => callback({
    learningPath: {
      create: async ({ data }) => {
        createdData.push(data);
        return { id: `path-${createdData.length}`, ...data };
      },
    },
  }),
};

(async () => {
  for (const type of [
    'STANDARD_STUDY',
    'EXAM_BLUEPRINT',
    'CLINICAL_COMPETENCY',
  ]) {
    await service.create({
      title: type,
      category: 'medicine',
      difficulty: 'beginner',
      estimatedDurationWeeks: 1,
      estimatedHoursPerWeek: 1,
      targetCareerStages: ['student'],
      type,
      pathStructure: { id: 'structure', title: type, description: '', modules: [], phases: [] },
    }, 'user-1');
  }
  await service.create({
    title: 'default',
    category: 'medicine',
    difficulty: 'beginner',
    estimatedDurationWeeks: 1,
    estimatedHoursPerWeek: 1,
    targetCareerStages: ['student'],
    pathStructure: { id: 'structure', title: 'default', description: '', modules: [], phases: [] },
  }, 'user-1');

  assert.deepEqual(
    createdData.map(data => data.pathType),
    [
      'STANDARD_STUDY',
      'EXAM_BLUEPRINT',
      'CLINICAL_COMPETENCY',
      'STANDARD_STUDY',
    ],
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_blueprint_readiness_distinguishes_no_evidence_and_partial_credit():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { BlueprintService } =
  require('./src/modules/education/assessment/services/blueprint.service.ts');

const service = Object.create(BlueprintService.prototype);
service.prisma = {
  learningPath: {
    findUnique: async () => ({
      id: 'path-1',
      title: 'Exam path',
      pathType: 'EXAM_BLUEPRINT',
      status: 'published',
      createdBy: 'user-1',
      blueprintMappings: [
        { topicId: 'topic-1', weight: 1, focusContext: 'THEORY', topic: { name: 'One' } },
        { topicId: 'topic-2', weight: 1, focusContext: 'APPLICATION', topic: { name: 'Two' } },
      ],
    }),
  },
  userResponse: {
    findMany: async () => [{
      isCorrect: false,
      score: 2,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      attempt: {
        maxScore: 4,
        completedAt: new Date('2026-01-02T00:00:00Z'),
        quizId: 'quiz-1',
        quiz: null,
      },
      question: { topicIds: ['topic-1'], quizQuestions: [
        { quizId: 'quiz-1', marks: 4, points: 4 },
      ] },
    }],
  },
};

(async () => {
  const result = await service.calculateBoardReadiness('user-1', 'path-1');
  assert.equal(result.readinessScore, 50);
  assert.equal(result.topicBreakdown[0].rawScore, 50);
  assert.equal(result.topicBreakdown[0].evidenceCount, 1);
  assert.equal(result.topicBreakdown[1].rawScore, null);
  assert.equal(result.topicBreakdown[1].evidenceCount, 0);
  assert.equal(result.topicBreakdown[1].evidenceType, 'none');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_granular_learning_path_eligibility_contract():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { evaluateLearningPathEligibility } =
  require('./src/common/utils/learning-path-eligibility.ts');

const legacy = evaluateLearningPathEligibility(['student'], 'student');
assert.equal(legacy.eligible, true);

const granularMatch = evaluateLearningPathEligibility(['student'], 'student', {
  targetProgressionStages: ['CLINICAL'],
  progressionStage: 'CLINICAL',
  pathHealthcareField: 'pharmacy',
  healthcareField: 'pharmacy',
});
assert.equal(granularMatch.eligible, true);

const mismatch = evaluateLearningPathEligibility(['student'], 'student', {
  targetProgressionStages: ['INTERNSHIP'],
  progressionStage: 'CLINICAL',
});
assert.equal(mismatch.eligible, false);
assert.deepEqual(mismatch.reasons, ['GRANULAR_STAGE_MISMATCH']);
"""
    )


def test_examination_and_blueprint_contract():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ExaminationService } =
  require('./src/modules/education/assessment/services/examination.service.ts');

const service = Object.create(ExaminationService.prototype);
const examinations = [];
const blueprints = [];
service.prisma = {
  examinationDefinition: {
    findUnique: async ({ where }) =>
      examinations.find(item => item.code === where.code || item.id === where.id) ?? null,
    create: async ({ data }) => {
      const record = { id: 'exam-1', isActive: true, blueprints: [], examPapers: [], institution: null, programme: null, ...data };
      examinations.push(record);
      return record;
    },
  },
  examinationBlueprint: {
    create: async ({ data }) => {
      const record = { id: 'blueprint-1', ...data };
      blueprints.push(record);
      return record;
    },
  },
};

(async () => {
  const exam = await service.create({
    code: 'PPB-BOARD-II',
    name: 'PPB Board II',
    category: 'professional_registration',
    healthcareField: 'pharmacy',
    jurisdiction: 'Kenya',
  });
  assert.equal(exam.code, 'PPB-BOARD-II');
  const blueprint = await service.createBlueprint(exam.id, {
    version: 2,
    title: '2026 Blueprint',
  });
  assert.equal(blueprint.version, 2);
  assert.equal(blueprints[0].examinationId, 'exam-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
