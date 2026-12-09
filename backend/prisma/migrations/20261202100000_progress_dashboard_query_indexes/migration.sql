CREATE INDEX IF NOT EXISTS "quiz_attempts_user_id_completed_at_idx"
  ON "quiz_attempts" ("user_id", "completed_at");

CREATE INDEX IF NOT EXISTS "study_sessions_user_id_end_time_idx"
  ON "study_sessions" ("user_id", "end_time");
