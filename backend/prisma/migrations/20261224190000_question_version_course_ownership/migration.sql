CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "questions_text_trgm_idx"
  ON "questions" USING GIN (lower("text") gin_trgm_ops)
  WHERE "is_active" = TRUE;

ALTER TABLE "user_flashcard_progress"
  ADD COLUMN "scheduling_state" JSONB;

ALTER TABLE "courses" ADD COLUMN "institution_id" TEXT;
CREATE INDEX "courses_institution_id_idx" ON "courses"("institution_id");
ALTER TABLE "courses"
  ADD CONSTRAINT "courses_institution_id_fkey"
  FOREIGN KEY ("institution_id") REFERENCES "institutions"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "courses" c
SET "institution_id" = u."institution_id"
FROM "users" u
WHERE c."created_by_id" = u."id"
  AND c."institution_id" IS NULL
  AND u."institution_id" IS NOT NULL;

UPDATE "questions" q
SET "success_rate" = response_metrics."success_rate"
FROM (
  SELECT
    "question_id",
    AVG(CASE WHEN "is_correct" THEN 1.0 ELSE 0.0 END) AS "success_rate"
  FROM "user_responses"
  GROUP BY "question_id"
) response_metrics
WHERE q."id" = response_metrics."question_id";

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
  (
    SELECT COALESCE(MAX(existing."version"), 0) + 1
    FROM "question_versions" existing
    WHERE existing."question_id" = q."id"
  ),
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
  'published',
  q."created_by",
  q."updated_at",
  q."updated_at"
FROM "questions" q
WHERE q."is_active" = TRUE
  AND NOT EXISTS (
    SELECT 1
    FROM "question_versions" published
    WHERE published."question_id" = q."id"
      AND published."status" = 'published'
  );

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
