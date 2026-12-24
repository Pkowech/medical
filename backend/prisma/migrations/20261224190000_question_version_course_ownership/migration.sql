CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE "user_flashcard_progress"
  ADD COLUMN "scheduling_state" JSONB;

ALTER TABLE "courses" ADD COLUMN "institution_id" TEXT;
CREATE INDEX "courses_institution_id_idx" ON "courses"("institution_id");
ALTER TABLE "courses"
  ADD CONSTRAINT "courses_institution_id_fkey"
  FOREIGN KEY ("institution_id") REFERENCES "institutions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "question_versions" (
  "id",
  "question_id",
  "version",
  "text",
  "type",
  "difficulty",
  "category",
  "explanation",
  "choices",
  "options_snapshot",
  "concepts_covered",
  "tags",
  "points",
  "status",
  "created_by",
  "created_at",
  "published_at"
)
SELECT
  gen_random_uuid()::TEXT,
  q."id",
  1,
  q."text",
  q."type",
  q."difficulty",
  q."category",
  q."explanation",
  q."choices",
  COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', o."id",
        'text', o."text",
        'isCorrect', o."is_correct",
        'order', o."order"
      ) ORDER BY o."order"
    )
    FROM "question_options" o
    WHERE o."question_id" = q."id"
  ), '[]'::JSONB),
  q."concepts_covered",
  q."tags",
  q."points",
  CASE WHEN q."is_active" THEN 'published' ELSE 'draft' END,
  q."created_by",
  q."created_at",
  CASE WHEN q."is_active" THEN q."created_at" ELSE NULL END
FROM "questions" q
WHERE NOT EXISTS (
  SELECT 1
  FROM "question_versions" qv
  WHERE qv."question_id" = q."id"
);

UPDATE "question_versions" qv
SET
  "status" = 'published',
  "published_at" = COALESCE(qv."published_at", qv."created_at")
FROM "questions" q
WHERE q."id" = qv."question_id"
  AND q."is_active" = TRUE
  AND qv."status" = 'draft';

UPDATE "quiz_questions" qq
SET "question_version_id" = (
  SELECT qv."id"
  FROM "question_versions" qv
  WHERE qv."question_id" = qq."question_id"
  ORDER BY
    CASE WHEN qv."status" = 'published' THEN 0 ELSE 1 END,
    qv."version" DESC
  LIMIT 1
)
WHERE qq."question_version_id" IS NULL;

ALTER TABLE "quiz_questions"
  ALTER COLUMN "question_version_id" SET NOT NULL;
