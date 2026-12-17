DO $$
BEGIN
  IF to_regclass('public.learning_goals') IS NOT NULL THEN
    BEGIN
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
    EXCEPTION
      WHEN duplicate_object THEN NULL;
    END;

    ALTER TABLE "learning_goals"
      ADD COLUMN IF NOT EXISTS "lifecycle_status" "GoalLifecycleStatus" NOT NULL DEFAULT 'planned';
  END IF;

  IF to_regclass('public.learning_goal_progress') IS NOT NULL THEN
    ALTER TABLE "learning_goal_progress"
      ADD COLUMN IF NOT EXISTS "idempotency_key" TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS "learning_goal_progress_idempotency_key_key"
      ON "learning_goal_progress"("idempotency_key");
  END IF;
END $$;
