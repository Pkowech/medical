BEGIN;

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "topic_progress"
    WHERE "topic_id" IS NOT NULL AND "material_id" IS NULL
    GROUP BY "user_id", "topic_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate user/topic progress rows must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "topic_progress"
    WHERE "material_id" IS NOT NULL
    GROUP BY "user_id", "material_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate user/material progress rows must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "topic_progress"
    WHERE "unit_id" IS NOT NULL
      AND "topic_id" IS NULL
      AND "material_id" IS NULL
    GROUP BY "user_id", "unit_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate user/unit progress rows must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "topic_progress"
    WHERE "course_id" IS NOT NULL
      AND "topic_id" IS NULL
      AND "material_id" IS NULL
      AND "unit_id" IS NULL
    GROUP BY "user_id", "course_id"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate user/course progress rows must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "topic_progress"
    WHERE "topic_id" IS NULL
      AND "material_id" IS NULL
      AND "unit_id" IS NULL
      AND "course_id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Progress rows without a target must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "questions" q
    LEFT JOIN "users" u ON u."id" = q."created_by"
    WHERE q."created_by" IS NOT NULL AND u."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Question creator IDs without matching users must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM "questions" q
    CROSS JOIN LATERAL unnest(q."topic_ids") AS array_topics("topic_id")
    LEFT JOIN "topics" t ON t."id" = array_topics."topic_id"
    WHERE t."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Question topic IDs without matching topics must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "user_roles" ur
    LEFT JOIN "users" u ON u."id" = ur."assigned_by"
    WHERE ur."assigned_by" IS NOT NULL AND u."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Role assigner IDs without matching users must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "schedule_events" e
    LEFT JOIN "units" u ON u."id" = e."unit_id"
    WHERE e."unit_id" IS NOT NULL AND u."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "schedule_events" e
    LEFT JOIN "topics" t ON t."id" = e."topic_id"
    WHERE e."topic_id" IS NOT NULL AND t."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "schedule_events" e
    LEFT JOIN "learning_goals" g ON g."id" = e."goal_id"
    WHERE e."goal_id" IS NOT NULL AND g."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "schedule_events" e
    LEFT JOIN "study_sessions" s ON s."id" = e."study_session_id"
    WHERE e."study_session_id" IS NOT NULL AND s."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "schedule_events" e
    LEFT JOIN "learning_paths" p ON p."id" = e."learning_path_id"
    WHERE e."learning_path_id" IS NOT NULL AND p."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Schedule event references without matching records must be reconciled before this migration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM "prediction_validations" pv
    LEFT JOIN "topics" t ON t."id" = pv."topic_id"
    WHERE pv."topic_id" IS NOT NULL AND t."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Prediction topic IDs without matching topics must be reconciled before this migration.';
  END IF;
END $$;

CREATE TABLE "question_topics" (
  "question_id" TEXT NOT NULL,
  "topic_id" TEXT NOT NULL,
  CONSTRAINT "question_topics_pkey" PRIMARY KEY ("question_id", "topic_id"),
  CONSTRAINT "question_topics_question_id_fkey"
    FOREIGN KEY ("question_id") REFERENCES "questions"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "question_topics_topic_id_fkey"
    FOREIGN KEY ("topic_id") REFERENCES "topics"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "question_topics_topic_id_idx"
  ON "question_topics" ("topic_id");
INSERT INTO "question_topics" ("question_id", "topic_id")
SELECT DISTINCT q."id", array_topics."topic_id"
FROM "questions" q
CROSS JOIN LATERAL unnest(q."topic_ids") AS array_topics("topic_id");

CREATE FUNCTION sync_question_topics_from_array() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "question_topics" WHERE "question_id" = NEW."id";
  INSERT INTO "question_topics" ("question_id", "topic_id")
  SELECT NEW."id", array_topics."topic_id"
  FROM unnest(NEW."topic_ids") AS array_topics("topic_id")
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "questions_sync_topic_links"
AFTER INSERT OR UPDATE OF "topic_ids" ON "questions"
FOR EACH ROW EXECUTE FUNCTION sync_question_topics_from_array();

ALTER TABLE "topic_progress"
  ADD CONSTRAINT "topic_progress_requires_target_check"
  CHECK (
    "topic_id" IS NOT NULL
    OR "material_id" IS NOT NULL
    OR "unit_id" IS NOT NULL
    OR "course_id" IS NOT NULL
  );

CREATE UNIQUE INDEX "topic_progress_user_topic_scope_uq"
  ON "topic_progress" ("user_id", "topic_id")
  WHERE "topic_id" IS NOT NULL AND "material_id" IS NULL;
CREATE UNIQUE INDEX "topic_progress_user_material_scope_uq"
  ON "topic_progress" ("user_id", "material_id")
  WHERE "material_id" IS NOT NULL;
CREATE UNIQUE INDEX "topic_progress_user_unit_scope_uq"
  ON "topic_progress" ("user_id", "unit_id")
  WHERE "unit_id" IS NOT NULL
    AND "topic_id" IS NULL
    AND "material_id" IS NULL;
CREATE UNIQUE INDEX "topic_progress_user_course_scope_uq"
  ON "topic_progress" ("user_id", "course_id")
  WHERE "course_id" IS NOT NULL
    AND "topic_id" IS NULL
    AND "material_id" IS NULL
    AND "unit_id" IS NULL;

ALTER TABLE "questions"
  ADD CONSTRAINT "questions_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "user_roles"
  ADD CONSTRAINT "user_roles_assigned_by_fkey"
  FOREIGN KEY ("assigned_by") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "schedule_events"
  ADD CONSTRAINT "schedule_events_unit_id_fkey"
  FOREIGN KEY ("unit_id") REFERENCES "units"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "schedule_events_topic_id_fkey"
  FOREIGN KEY ("topic_id") REFERENCES "topics"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "schedule_events_goal_id_fkey"
  FOREIGN KEY ("goal_id") REFERENCES "learning_goals"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "schedule_events_study_session_id_fkey"
  FOREIGN KEY ("study_session_id") REFERENCES "study_sessions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "schedule_events_learning_path_id_fkey"
  FOREIGN KEY ("learning_path_id") REFERENCES "learning_paths"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prediction_validations"
  ADD CONSTRAINT "prediction_validations_topic_id_fkey"
  FOREIGN KEY ("topic_id") REFERENCES "topics"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "prediction_validations_topic_id_idx"
  ON "prediction_validations" ("topic_id");

ALTER TABLE "security_events"
  ALTER COLUMN "user_id" DROP NOT NULL;
ALTER TABLE "security_events"
  DROP CONSTRAINT IF EXISTS "security_events_user_id_fkey",
  ADD CONSTRAINT "security_events_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "security_audits"
  DROP CONSTRAINT IF EXISTS "security_audits_user_id_fkey",
  ADD CONSTRAINT "security_audits_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "questions"
  ALTER COLUMN "text" TYPE TEXT;
CREATE INDEX "questions_topic_ids_gin_idx"
  ON "questions" USING GIN ("topic_ids");
CREATE INDEX "schedule_events_user_date_idx"
  ON "schedule_events" ("user_id", "start_date");

ALTER TABLE "email_verification_tokens"
  RENAME COLUMN "token" TO "token_hash";
UPDATE "email_verification_tokens"
SET "token_hash" = encode(digest(convert_to("token_hash", 'UTF8'), 'sha256'), 'hex');
ALTER TABLE "email_verification_tokens"
  RENAME CONSTRAINT "email_verification_tokens_token_key"
  TO "email_verification_tokens_token_hash_key";
DROP INDEX IF EXISTS "email_verification_tokens_token_idx";
DROP INDEX IF EXISTS "email_verification_tokens_user_id_idx";

ALTER TABLE "user_sessions"
  RENAME COLUMN "token" TO "token_hash";
UPDATE "user_sessions"
SET "token_hash" = encode(digest(convert_to("token_hash", 'UTF8'), 'sha256'), 'hex');
ALTER TABLE "user_sessions"
  RENAME CONSTRAINT "user_sessions_token_key"
  TO "user_sessions_token_hash_key";
DROP INDEX IF EXISTS "user_sessions_token_idx";

DROP INDEX IF EXISTS "users_email_idx";
DROP INDEX IF EXISTS "users_username_idx";
DROP INDEX IF EXISTS "courses_code_idx";
DROP INDEX IF EXISTS "roles_name_idx";
DROP INDEX IF EXISTS "permissions_name_idx";
DROP INDEX IF EXISTS "role_permissions_role_id_permission_id_idx";
DROP INDEX IF EXISTS "user_roles_user_id_role_id_idx";
DROP INDEX IF EXISTS "user_roles_user_id_idx";
DROP INDEX IF EXISTS "course_categories_slug_idx";
DROP INDEX IF EXISTS "user_learning_analytics_user_id_idx";
DROP INDEX IF EXISTS "medical_synonyms_term_idx";
DROP INDEX IF EXISTS "topic_progress_user_id_idx";
DROP INDEX IF EXISTS "course_enrollments_user_id_idx";

COMMIT;
