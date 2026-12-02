from ts_runtime import run_typescript


def test_academic_planning_preview_is_workload_bounded_and_idempotent():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AcademicPlanningService } =
  require('./src/modules/education/courses/services/academic-planning.service.ts');

const topic = {
  id: 'topic-1',
  name: 'Antibiotics',
  unitId: 'unit-1',
  estimatedMinutes: 90,
  unit: { courseId: 'course-1' },
};
const prisma = {
  topic: { findUnique: async () => topic },
  userSkillState: { findMany: async () => [] },
  scheduleEvent: {
    findMany: async () => [],
  },
};
const service = new AcademicPlanningService(prisma);

(async () => {
  const request = {
    topicId: 'topic-1',
    startDate: '2026-12-01T00:00:00.000Z',
    targetDate: '2026-12-08T00:00:00.000Z',
    weeklyHours: 2,
    sessionMinutes: 45,
  };
  const previewA = await service.preview('user-1', request);
  const previewB = await service.preview('user-1', request);

  assert.equal(previewA.approvalStatus, 'preview');
  assert.notEqual(previewA.proposalId, previewB.proposalId);
  assert.equal(previewA.items.length, previewB.items.length);
  assert.equal(previewA.items.length, 2);
  assert(previewA.items.every(item =>
    item.estimatedMinutes <= 45 &&
    item.sourceKey.startsWith(previewA.proposalId)));
  assert(previewA.workload.scheduledMinutes <= previewA.workload.weeklyCapacityMinutes);
})();
""",
    )


def test_academic_planning_preview_adds_approved_adaptive_review_for_weak_topics():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AcademicPlanningService } =
  require('./src/modules/education/courses/services/academic-planning.service.ts');

const service = new AcademicPlanningService({
  topic: {
    findUnique: async () => ({
      id: 'topic-1',
      name: 'Antibiotics',
      unitId: 'unit-1',
      estimatedMinutes: 90,
      unit: { courseId: 'course-1' },
    }),
  },
  userSkillState: {
    findMany: async ({ where }) => {
      assert.equal(where.userId, 'user-1');
      assert.deepEqual(where.skillId.in, ['topic-1']);
      return [{ skillId: 'topic-1', pKnown: 0.4 }];
    },
  },
  scheduleEvent: { findMany: async () => [] },
});

(async () => {
  const preview = await service.preview('user-1', {
    topicId: 'topic-1',
    startDate: '2026-12-01T00:00:00.000Z',
    targetDate: '2026-12-08T00:00:00.000Z',
    weeklyHours: 2,
    sessionMinutes: 45,
  });
  const adaptiveItems = preview.items.filter(
    item => item.metadata.phase === 'adaptive_revision',
  );
  const phase = preview.phases.find(item => item.type === 'adaptive_revision');

  assert.equal(phase.status, 'planned_from_assessment_evidence');
  assert.equal(phase.assessedTopicCount, 1);
  assert.equal(phase.weakTopicCount, 1);
  assert.equal(adaptiveItems.length, 1);
  assert.equal(adaptiveItems[0].estimatedMinutes, 27);
  assert.equal(adaptiveItems[0].metadata.assessmentMastery, 0.4);
  assert(adaptiveItems[0].title.includes('adaptive review'));
})();
"""
    )


def test_academic_planning_signature_covers_metadata_and_scope_is_exact():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AcademicPlanningService } =
  require('./src/modules/education/courses/services/academic-planning.service.ts');
const item = {
  sourceKey: 'academic-plan:user-1:unit:unit-1:session:1',
  kind: 'unit',
  resourceId: 'unit-1',
  title: 'Study Unit',
  date: '2026-12-02T09:00:00.000Z',
  endDate: '2026-12-02T10:00:00.000Z',
  estimatedMinutes: 60,
  metadata: { courseId: 'course-1', phase: 'reading' },
};
const service = new AcademicPlanningService({
  unit: { findUnique: async () => ({ id: 'unit-1', courseId: 'course-1' }) },
  academicPlanApproval: { findUnique: async () => null },
  $transaction: async operation => {
    return operation({
      academicPlanApproval: {
        findUnique: async () => null,
        create: async () => ({ id: 'approval-1' }),
        updateMany: async () => ({ count: 1 }),
      },
      scheduleEvent: { findUnique: async () => null, upsert: async () => ({}) },
      learningGoal: { findUnique: async () => null, upsert: async () => ({}) },
      deadline: { findUnique: async () => null, upsert: async () => ({}) },
      scheduleEvent: { findUnique: async () => null, upsert: async () => ({}) },
    });
  },
});
const proposalId = 'academic-plan:user-1:unit:unit-1:proposal-1';
const expiresAt = '2099-01-01T00:00:00.000Z';
const signature = service.signProposal({
  proposalId,
  expiresAt,
  scope: { kind: 'unit', id: 'unit-1' },
  items: [item],
});
const tampered = { ...item, metadata: { courseId: 'course-2', phase: 'exam' } };
const tamperedSignature = service.signProposal({
  proposalId,
  expiresAt,
  scope: { kind: 'unit', id: 'unit-1' },
  items: [tampered],
});
assert.notEqual(signature, tamperedSignature);
(async () => {
  await assert.rejects(
    () => service.approve('user-1', {
      proposalId,
      unitId: 'unit-1',
      courseId: 'course-1',
      expiresAt,
      proposalSignature: tamperedSignature,
      items: [tampered],
    }),
    /exactly one/,
  );
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
""",
    )


def test_academic_planning_slot_preserves_requested_start_and_avoids_overlap():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AcademicPlanningService } =
  require('./src/modules/education/courses/services/academic-planning.service.ts');
const service = new AcademicPlanningService({});
const requested = new Date('2026-12-01T14:30:00.000Z');
const target = new Date('2026-12-01T18:00:00.000Z');
const occupied = [{
  start: new Date('2026-12-01T14:30:00.000Z'),
  end: new Date('2026-12-01T15:30:00.000Z'),
}];
const slot = service.findNextSlot(requested, 60, target, occupied, 240, []);
assert(slot);
assert(slot.getTime() >= requested.getTime());
assert(slot.getTime() >= occupied[0].end.getTime());
assert(slot.getTime() + 60 * 60000 <= target.getTime());
"""
    )


def test_academic_planning_approval_upserts_stable_sources():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { AcademicPlanningService } =
  require('./src/modules/education/courses/services/academic-planning.service.ts');

const calls = { events: [], goals: [], deadlines: [], deletes: [], links: [] };
const tx = {
  scheduleEvent: {
    deleteMany: async (args) => { calls.deletes.push(args); return { count: 0 }; },
    updateMany: async (args) => { calls.links.push(args); return { count: 1 }; },
    upsert: async (args) => {
      calls.events.push(args);
      return { id: 'event-1', ...args.create };
    },
  },
  learningGoal: {
    deleteMany: async (args) => { calls.deletes.push(args); return { count: 0 }; },
    upsert: async (args) => {
      calls.goals.push(args);
      return { id: 'goal-1', ...args.create };
    },
  },
  deadline: {
    deleteMany: async (args) => { calls.deletes.push(args); return { count: 0 }; },
    upsert: async (args) => { calls.deadlines.push(args); return args.create; },
  },
};
const prisma = {
  unit: {
    findUnique: async () => ({
      id: 'unit-1',
      courseId: 'course-1',
    }),
  },
  $transaction: async (operation) => operation(tx),
};
const service = new AcademicPlanningService(prisma);

(async () => {
  const item = {
    sourceKey: 'academic-plan:user-1:unit:unit-1:unit:unit-1:session:1',
    goalSourceKey: 'academic-plan:user-1:unit:unit-1:goal:unit:unit-1',
    deadlineSourceKey: 'academic-plan:user-1:unit:unit-1:deadline:unit-1',
    kind: 'unit',
    resourceId: 'unit-1',
    title: 'Study Unit One',
    date: '2026-12-02T09:00:00.000Z',
    endDate: '2026-12-02T10:00:00.000Z',
    estimatedMinutes: 60,
  };
  const proposalId = 'academic-plan:user-1:unit:unit-1';
  const expiresAt = '2099-01-01T00:00:00.000Z';
  const proposalSignature = service.signProposal({
    proposalId,
    expiresAt,
    scope: { kind: 'unit', id: 'unit-1' },
    items: [item, item],
  });
  const result = await service.approve('user-1', {
    proposalId,
    unitId: 'unit-1',
    expiresAt,
    proposalSignature,
    items: [item, item],
  });

  assert.equal(result.approvalStatus, 'approved');
  assert.equal(result.approvedEvents, 2);
  assert.equal(calls.events.length, 2);
  assert.equal(calls.goals[0].where.sourceKey, item.goalSourceKey);
  assert.equal(calls.deadlines[0].where.sourceKey, item.deadlineSourceKey);
  assert.equal(calls.links.length, 2);
  assert.equal(calls.links[0].data.goalId, 'goal-1');
  assert.equal(calls.links[0].where.id, 'event-1');
})();
""",
    )
