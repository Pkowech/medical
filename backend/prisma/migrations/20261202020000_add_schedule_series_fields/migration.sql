ALTER TABLE "schedule_events"
ADD COLUMN IF NOT EXISTS "series_id" TEXT,
ADD COLUMN IF NOT EXISTS "cancelled_occurrences" JSONB,
ADD COLUMN IF NOT EXISTS "time_zone" TEXT;

CREATE INDEX IF NOT EXISTS "schedule_events_user_series_idx"
ON "schedule_events"("user_id", "series_id");
