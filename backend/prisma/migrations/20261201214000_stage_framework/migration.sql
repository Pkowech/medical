-- Stage 2: additive progression framework
ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "progression_stage" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "programme_id" TEXT,
  ADD COLUMN IF NOT EXISTS "institution_id" TEXT,
  ADD COLUMN IF NOT EXISTS "jurisdiction" VARCHAR(100);

CREATE TABLE IF NOT EXISTS "progression_stages" (
  "id" TEXT PRIMARY KEY,
  "code" VARCHAR(64) NOT NULL,
  "name" VARCHAR(255) NOT NULL,
  "broad_career_stage" VARCHAR(32) NOT NULL,
  "healthcare_field" VARCHAR(80),
  "programme_id" TEXT,
  "institution_id" TEXT,
  "jurisdiction" VARCHAR(100),
  "specialization" VARCHAR(120),
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "progression_stages_programme_id_fkey"
    FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE SET NULL,
  CONSTRAINT "progression_stages_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "progression_stages_code_healthcare_field_institution_id_key"
  ON "progression_stages" ("code", "healthcare_field", "institution_id");

CREATE TABLE IF NOT EXISTS "user_progression_profiles" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL,
  "stage_id" TEXT NOT NULL,
  "institution_id" TEXT,
  "programme_id" TEXT,
  "specialization" VARCHAR(120),
  "jurisdiction" VARCHAR(100),
  "start_date" TIMESTAMPTZ,
  "end_date" TIMESTAMPTZ,
  "is_primary" BOOLEAN NOT NULL DEFAULT true,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_progression_profiles_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "user_progression_profiles_stage_id_fkey"
    FOREIGN KEY ("stage_id") REFERENCES "progression_stages"("id") ON DELETE RESTRICT,
  CONSTRAINT "user_progression_profiles_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL,
  CONSTRAINT "user_progression_profiles_programme_id_fkey"
    FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "user_progression_profiles_user_id_is_primary_idx"
  ON "user_progression_profiles" ("user_id", "is_primary");

-- Learning path additive audience and examination associations
ALTER TABLE "learning_paths"
  ADD COLUMN IF NOT EXISTS "target_progression_stages" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "healthcare_field" TEXT,
  ADD COLUMN IF NOT EXISTS "programme_id" TEXT,
  ADD COLUMN IF NOT EXISTS "institution_id" TEXT,
  ADD COLUMN IF NOT EXISTS "jurisdiction" TEXT,
  ADD COLUMN IF NOT EXISTS "prerequisites" JSONB,
  ADD COLUMN IF NOT EXISTS "eligibility_metadata" JSONB,
  ADD COLUMN IF NOT EXISTS "examination_id" TEXT,
  ADD COLUMN IF NOT EXISTS "examination_blueprint_id" TEXT;


-- Stage 3: configurable examinations and versioned blueprints
CREATE TABLE IF NOT EXISTS "examination_definitions" (
  "id" TEXT PRIMARY KEY,
  "code" VARCHAR(100) NOT NULL UNIQUE,
  "name" VARCHAR(255) NOT NULL,
  "authority" VARCHAR(255),
  "institution_id" TEXT,
  "healthcare_field" VARCHAR(80),
  "profession_cadre" VARCHAR(100),
  "jurisdiction" VARCHAR(100),
  "category" VARCHAR(100) NOT NULL,
  "programme_id" TEXT,
  "progression_stage" VARCHAR(64),
  "part_or_level" VARCHAR(100),
  "description" TEXT,
  "eligibility" JSONB,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "official_url" TEXT,
  "metadata" JSONB,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "examination_definitions_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL,
  CONSTRAINT "examination_definitions_programme_id_fkey"
    FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id") ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS "examination_blueprints" (
  "id" TEXT PRIMARY KEY,
  "examination_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "effective_from" TIMESTAMPTZ,
  "effective_to" TIMESTAMPTZ,
  "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "publication_status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "provenance" JSONB,
  "description" TEXT,
  "metadata" JSONB,
  "institution_id" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "examination_blueprints_examination_id_fkey"
    FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id") ON DELETE CASCADE,
  CONSTRAINT "examination_blueprints_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE SET NULL,
  CONSTRAINT "examination_blueprints_unique_version"
    UNIQUE ("examination_id", "version")
);

ALTER TABLE "blueprint_mappings"
  ADD COLUMN IF NOT EXISTS "examination_blueprint_id" TEXT;

ALTER TABLE "blueprint_mappings"
  ADD CONSTRAINT "blueprint_mappings_examination_blueprint_id_fkey"
  FOREIGN KEY ("examination_blueprint_id")
  REFERENCES "examination_blueprints"("id") ON DELETE CASCADE;

ALTER TABLE "exam_papers"
  ADD COLUMN IF NOT EXISTS "examination_id" TEXT,
  ADD COLUMN IF NOT EXISTS "examination_blueprint_id" TEXT;

ALTER TABLE "exam_papers"
  ADD CONSTRAINT "exam_papers_examination_id_fkey"
  FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "exam_papers_examination_blueprint_id_fkey"
  FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id") ON DELETE SET NULL;

ALTER TABLE "learning_paths"
  ADD CONSTRAINT "learning_paths_examination_id_fkey"
  FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id") ON DELETE SET NULL,
  ADD CONSTRAINT "learning_paths_examination_blueprint_id_fkey"
  FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id") ON DELETE SET NULL;
