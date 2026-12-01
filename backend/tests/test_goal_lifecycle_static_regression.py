from pathlib import Path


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
    assert 'ADD COLUMN "lifecycle_status"' in migration
    assert 'CREATE UNIQUE INDEX "learning_goal_progress_idempotency_key_key"' in migration


def test_goal_service_uses_owned_goal_analytics_and_atomic_progress():
    service = (
        ROOT / "src" / "modules" / "education" / "courses" /
        "services" / "learning-goals.service.ts"
    ).read_text(encoding="utf-8")

    assert "where: { id: goalId, userId }" in service
    assert "typeof (this.prisma as PrismaService &" in service
    assert "idempotencyKey: progressData.idempotencyKey" in service
    assert "lifecycleStatus:" in service
