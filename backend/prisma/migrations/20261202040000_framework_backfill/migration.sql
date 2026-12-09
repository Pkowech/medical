-- Explicit, idempotent framework backfills only. Values are never inferred from studyYear.

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-preclinical', 'PRECLINICAL', 'Preclinical', 'student', 10, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'PRECLINICAL' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-clinical', 'CLINICAL', 'Clinical', 'student', 20, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'CLINICAL' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-pre-internship', 'PRE_INTERNSHIP', 'Pre-internship', 'student', 30, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'PRE_INTERNSHIP' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-internship', 'INTERNSHIP', 'Internship', 'student', 40, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'INTERNSHIP' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-post-internship', 'POST_INTERNSHIP', 'Post-internship', 'professional', 50, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'POST_INTERNSHIP' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-postgraduate', 'POSTGRADUATE', 'Postgraduate', 'postgraduate', 60, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'POSTGRADUATE' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-professional', 'PROFESSIONAL', 'Professional', 'professional', 70, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'PROFESSIONAL' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

INSERT INTO "progression_stages"
  ("id", "code", "name", "broad_career_stage", "sort_order", "is_active", "created_at", "updated_at")
SELECT 'stage-cpd', 'CPD', 'Continuing Professional Development', 'professional', 80, true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1 FROM "progression_stages"
  WHERE "code" = 'CPD' AND "healthcare_field" IS NULL AND "institution_id" IS NULL
);

-- Populate only explicit preference values. Legacy free-text target examinations remain unchanged.
UPDATE "users"
SET "progression_stage" = "preferences"->>'progressionStage'
WHERE "progression_stage" IS NULL
  AND jsonb_typeof("preferences") = 'object'
  AND "preferences"->>'progressionStage' IN (
    'PRECLINICAL', 'CLINICAL', 'PRE_INTERNSHIP', 'INTERNSHIP',
    'POST_INTERNSHIP', 'POSTGRADUATE', 'PROFESSIONAL', 'CPD'
  );

UPDATE "users"
SET "jurisdiction" = "preferences"->>'jurisdiction'
WHERE "jurisdiction" IS NULL
  AND jsonb_typeof("preferences") = 'object'
  AND NULLIF(BTRIM("preferences"->>'jurisdiction'), '') IS NOT NULL;

UPDATE "users"
SET "programme_id" = "preferences"->>'programmeId'
WHERE "programme_id" IS NULL
  AND jsonb_typeof("preferences") = 'object'
  AND NULLIF(BTRIM("preferences"->>'programmeId'), '') IS NOT NULL;

UPDATE "users"
SET "institution_id" = "preferences"->>'institutionId'
WHERE "institution_id" IS NULL
  AND jsonb_typeof("preferences") = 'object'
  AND NULLIF(BTRIM("preferences"->>'institutionId'), '') IS NOT NULL;
