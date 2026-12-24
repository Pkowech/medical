CREATE TYPE "QuestionAuditActorType" AS ENUM ('user', 'system', 'unknown');

ALTER TABLE "question_audit_events"
  ADD COLUMN "actor_type" "QuestionAuditActorType" NOT NULL DEFAULT 'user',
  ADD COLUMN "actor_label" TEXT;

UPDATE "question_audit_events" event
SET
  "actor_type" = 'system',
  "actor_label" = event."actor_id",
  "actor_id" = NULL
WHERE event."actor_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM "users" actor
    WHERE actor."id" = event."actor_id"
  );

UPDATE "question_audit_events"
SET "actor_type" = 'unknown'
WHERE "actor_id" IS NULL
  AND "actor_label" IS NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "question_audit_events" event
    LEFT JOIN "questions" question ON question."id" = event."question_id"
    WHERE question."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Question audit events contain orphaned question IDs';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM "question_audit_events" event
    LEFT JOIN "question_versions" version ON version."id" = event."version_id"
    WHERE event."version_id" IS NOT NULL
      AND version."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Question audit events contain orphaned version IDs';
  END IF;
END
$$;

ALTER TABLE "question_audit_events"
  ADD CONSTRAINT "question_audit_events_question_id_fkey"
  FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "question_audit_events"
  ADD CONSTRAINT "question_audit_events_version_id_fkey"
  FOREIGN KEY ("version_id") REFERENCES "question_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "question_audit_events"
  ADD CONSTRAINT "question_audit_events_actor_id_fkey"
  FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
