CREATE TYPE "GoalLifecycleStatus" AS ENUM (
  'planned',
  'active',
  'paused',
  'completed',
  'cancelled',
  'abandoned',
  'expired',
  'blocked'
);

ALTER TABLE "learning_goals"
ADD COLUMN "lifecycle_status" "GoalLifecycleStatus" NOT NULL DEFAULT 'planned';

UPDATE "learning_goals"
SET "lifecycle_status" = CASE
  WHEN "status" = 'completed' THEN 'completed'
  WHEN "status" = 'dropped' THEN 'cancelled'
  WHEN "status" = 'in_progress' THEN 'active'
  WHEN "status" = 'active' THEN 'active'
  WHEN "status" = 'not_started' THEN 'planned'
  ELSE 'planned'
END;

ALTER TABLE "learning_goal_progress"
ADD COLUMN "idempotency_key" TEXT,
ADD COLUMN "entry_type" TEXT,
ADD COLUMN "notes" TEXT,
ADD COLUMN "metadata" JSONB;

CREATE UNIQUE INDEX "learning_goal_progress_idempotency_key_key"
ON "learning_goal_progress"("idempotency_key")
WHERE "idempotency_key" IS NOT NULL;

ALTER TABLE "schedule_events"
ADD COLUMN "source_key" TEXT;

CREATE UNIQUE INDEX "schedule_events_source_key_key"
ON "schedule_events"("source_key")
WHERE "source_key" IS NOT NULL;
