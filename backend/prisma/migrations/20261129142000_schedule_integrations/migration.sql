ALTER TABLE "schedule_events"
  ADD COLUMN IF NOT EXISTS "goal_id" TEXT,
  ADD COLUMN IF NOT EXISTS "study_session_id" TEXT,
  ADD COLUMN IF NOT EXISTS "unit_id" TEXT;

CREATE INDEX IF NOT EXISTS "schedule_events_goal_id_idx"
  ON "schedule_events"("goal_id");
CREATE INDEX IF NOT EXISTS "schedule_events_study_session_id_idx"
  ON "schedule_events"("study_session_id");
CREATE INDEX IF NOT EXISTS "schedule_events_unit_id_idx"
  ON "schedule_events"("unit_id");
