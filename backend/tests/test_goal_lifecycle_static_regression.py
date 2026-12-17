from pathlib import Path

from ts_runtime import run_typescript


ROOT = Path(__file__).resolve().parents[1]


def test_goal_lifecycle_schema_and_migration_are_additive():
    schema = (ROOT / "prisma" / "schema.prisma").read_text(encoding="utf-8")
    migration = (
        ROOT / "prisma" / "migrations" /
        "20261201000000_add_goal_lifecycle_status" / "migration.sql"
    ).read_text(encoding="utf-8")

    assert "lifecycleStatus" in schema
    assert "enum GoalLifecycleStatus" in schema
    assert "idempotencyKey" in schema
    assert 'ADD COLUMN IF NOT EXISTS "lifecycle_status"' in migration
    assert (
        'CREATE UNIQUE INDEX IF NOT EXISTS "learning_goal_progress_idempotency_key_key"'
        in migration
    )


def test_goal_service_uses_owned_goal_analytics_and_atomic_progress():
    service = (
        ROOT / "src" / "modules" / "education" / "courses" /
        "services" / "learning-goals.service.ts"
    ).read_text(encoding="utf-8")

    assert "where: { id: goalId, userId }" in service
    assert "typeof (this.prisma as PrismaService &" in service
    assert "idempotencyKey: progressData.idempotencyKey" in service
    assert "lifecycleStatus:" in service


def test_goal_analytics_matches_lifecycle_completion_and_deadline_rules():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { LearningGoalsService } =
  require('./src/modules/education/courses/services/learning-goals.service.ts');
const service = Object.create(LearningGoalsService.prototype);
const now = new Date();
const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12));
const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
service.logger = { error() {} };
service.prisma = {
  learningGoal: {
    findMany: async ({ where }) => {
      assert.deepEqual(where, { userId: 'user-1' });
      return [
        { id: 'active', title: 'Active', status: 'inProgress', lifecycleStatus: 'active', priority: 1, streakCount: 2, targetDate: tomorrow, completedAt: null, createdAt: today },
        { id: 'planned', title: 'Planned', status: 'notStarted', lifecycleStatus: 'planned', priority: 1, streakCount: 0, targetDate: today, completedAt: null, createdAt: today },
        { id: 'completed', title: 'Completed', status: 'completed', lifecycleStatus: 'completed', priority: 1, streakCount: 1, targetDate: tomorrow, completedAt: today, createdAt: today },
        { id: 'paused', title: 'Paused', status: 'paused', lifecycleStatus: 'paused', priority: 1, streakCount: 1, targetDate: tomorrow, completedAt: null, createdAt: today },
        { id: 'cancelled', title: 'Cancelled', status: 'dropped', lifecycleStatus: 'cancelled', priority: 1, streakCount: 1, targetDate: tomorrow, completedAt: null, createdAt: today },
      ];
    },
  },
  userActivity: { findMany: async () => [] },
};

(async () => {
  const result = await service.getAnalytics('user-1');
  assert.equal(result.activeGoals, 1);
  assert.equal(result.completedGoals, 1);
  assert.equal(result.plannedGoals, 1);
  assert.equal(result.pausedGoals, 1);
  assert.ok(Math.abs(result.completionRate - (100 / 3)) < 0.01);
  assert.deepEqual(result.streakGoalIds, ['active']);
  assert.deepEqual(result.upcomingDeadlines.map(({ goalId }) => goalId), ['planned', 'active']);
  assert.equal(result.upcomingDeadlines[0].daysRemaining, 0);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )


def test_goal_streak_endpoint_rejects_another_users_id():
    run_typescript(
        r"""
const assert = require('node:assert/strict');
const { ForbiddenException } = require('@nestjs/common');
const { LearningGoalsController } =
  require('./src/modules/education/courses/controllers/learning-goals.controller.ts');
const controller = Object.create(LearningGoalsController.prototype);
let requestedUserId;
controller.learningGoalsService = {
  getUserStreakInfo: async userId => {
    requestedUserId = userId;
    return { currentStreak: 1 };
  },
};

(async () => {
  await assert.rejects(
    controller.getStreak('other-user', { user: { id: 'user-1' } }),
    ForbiddenException,
  );
  assert.deepEqual(
    await controller.getStreak('user-1', { user: { id: 'user-1' } }),
    { currentStreak: 1 },
  );
  assert.equal(requestedUserId, 'user-1');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
"""
    )
