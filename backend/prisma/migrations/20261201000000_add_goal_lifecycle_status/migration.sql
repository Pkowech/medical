DO $$ BEGIN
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
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "learning_goals"
ADD COLUMN IF NOT EXISTS "lifecycle_status" "GoalLifecycleStatus" NOT NULL DEFAULT 'planned';

UPDATE "learning_goals"
SET "lifecycle_status" = CASE
  WHEN "status" = 'completed' THEN 'completed'::"GoalLifecycleStatus"
  WHEN "status" = 'dropped' THEN 'cancelled'::"GoalLifecycleStatus"
  WHEN "status" = 'in_progress' THEN 'active'::"GoalLifecycleStatus"
  WHEN "status" = 'active' THEN 'active'::"GoalLifecycleStatus"
  WHEN "status" = 'not_started' THEN 'planned'::"GoalLifecycleStatus"
  ELSE 'planned'::"GoalLifecycleStatus"
END;

ALTER TABLE "learning_goal_progress"
ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT,
ADD COLUMN IF NOT EXISTS "entry_type" TEXT,
ADD COLUMN IF NOT EXISTS "notes" TEXT,
ADD COLUMN IF NOT EXISTS "metadata" JSONB;

CREATE UNIQUE INDEX IF NOT EXISTS "learning_goal_progress_idempotency_key_key"
ON "learning_goal_progress"("idempotency_key")
WHERE "idempotency_key" IS NOT NULL;

ALTER TABLE "schedule_events"
ADD COLUMN IF NOT EXISTS "source_key" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "schedule_events_source_key_key"
ON "schedule_events"("source_key")
WHERE "source_key" IS NOT NULL;
