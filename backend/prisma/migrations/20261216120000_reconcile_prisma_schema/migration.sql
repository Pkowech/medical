-- Bring the deployed schema in line with the current Prisma relations and indexes.
-- Fail with a useful message if rows would violate the newly enforced links.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "exam_papers" e
    LEFT JOIN "examination_definitions" d ON d."id" = e."examination_id"
    WHERE e."examination_id" IS NOT NULL AND d."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "exam_papers" e
    LEFT JOIN "examination_blueprints" b ON b."id" = e."examination_blueprint_id"
    WHERE e."examination_blueprint_id" IS NOT NULL AND b."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "learning_paths" p
    LEFT JOIN "examination_definitions" d ON d."id" = p."examination_id"
    WHERE p."examination_id" IS NOT NULL AND d."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "learning_paths" p
    LEFT JOIN "examination_blueprints" b ON b."id" = p."examination_blueprint_id"
    WHERE p."examination_blueprint_id" IS NOT NULL AND b."id" IS NULL
  ) OR EXISTS (
    SELECT 1 FROM "blueprint_mappings" m
    LEFT JOIN "examination_blueprints" b ON b."id" = m."examination_blueprint_id"
    WHERE m."examination_blueprint_id" IS NOT NULL AND b."id" IS NULL
  ) THEN
    RAISE EXCEPTION 'Examination records contain orphan references; reconcile them before applying examination foreign keys.';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "examination_blueprints_examination_id_status_idx"
  ON "examination_blueprints"("examination_id", "status");
CREATE INDEX IF NOT EXISTS "examination_blueprints_effective_from_effective_to_idx"
  ON "examination_blueprints"("effective_from", "effective_to");
CREATE INDEX IF NOT EXISTS "examination_definitions_healthcare_field_idx"
  ON "examination_definitions"("healthcare_field");
CREATE INDEX IF NOT EXISTS "examination_definitions_jurisdiction_idx"
  ON "examination_definitions"("jurisdiction");
CREATE INDEX IF NOT EXISTS "examination_definitions_category_idx"
  ON "examination_definitions"("category");
CREATE INDEX IF NOT EXISTS "examination_definitions_progression_stage_idx"
  ON "examination_definitions"("progression_stage");
CREATE INDEX IF NOT EXISTS "examination_definitions_is_active_idx"
  ON "examination_definitions"("is_active");
CREATE INDEX IF NOT EXISTS "progression_stages_broad_career_stage_idx"
  ON "progression_stages"("broad_career_stage");
CREATE INDEX IF NOT EXISTS "progression_stages_healthcare_field_idx"
  ON "progression_stages"("healthcare_field");
CREATE INDEX IF NOT EXISTS "progression_stages_programme_id_idx"
  ON "progression_stages"("programme_id");
CREATE INDEX IF NOT EXISTS "progression_stages_institution_id_idx"
  ON "progression_stages"("institution_id");
CREATE INDEX IF NOT EXISTS "user_progression_profiles_stage_id_idx"
  ON "user_progression_profiles"("stage_id");

ALTER TABLE "blueprint_mappings"
  DROP CONSTRAINT IF EXISTS "blueprint_mappings_examination_blueprint_id_fkey",
  ADD CONSTRAINT "blueprint_mappings_examination_blueprint_id_fkey"
    FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "exam_papers"
  DROP CONSTRAINT IF EXISTS "exam_papers_examination_id_fkey",
  DROP CONSTRAINT IF EXISTS "exam_papers_examination_blueprint_id_fkey",
  ADD CONSTRAINT "exam_papers_examination_id_fkey"
    FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "exam_papers_examination_blueprint_id_fkey"
    FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "examination_blueprints"
  DROP CONSTRAINT IF EXISTS "examination_blueprints_examination_id_fkey",
  DROP CONSTRAINT IF EXISTS "examination_blueprints_institution_id_fkey",
  ADD CONSTRAINT "examination_blueprints_examination_id_fkey"
    FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "examination_blueprints_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "examination_definitions"
  DROP CONSTRAINT IF EXISTS "examination_definitions_institution_id_fkey",
  DROP CONSTRAINT IF EXISTS "examination_definitions_programme_id_fkey",
  ADD CONSTRAINT "examination_definitions_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "examination_definitions_programme_id_fkey"
    FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "learning_paths"
  DROP CONSTRAINT IF EXISTS "learning_paths_examination_id_fkey",
  DROP CONSTRAINT IF EXISTS "learning_paths_examination_blueprint_id_fkey",
  ADD CONSTRAINT "learning_paths_examination_id_fkey"
    FOREIGN KEY ("examination_id") REFERENCES "examination_definitions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "learning_paths_examination_blueprint_id_fkey"
    FOREIGN KEY ("examination_blueprint_id") REFERENCES "examination_blueprints"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "progression_stages"
  DROP CONSTRAINT IF EXISTS "progression_stages_programme_id_fkey",
  DROP CONSTRAINT IF EXISTS "progression_stages_institution_id_fkey",
  ADD CONSTRAINT "progression_stages_programme_id_fkey"
    FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "progression_stages_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "user_progression_profiles"
  DROP CONSTRAINT IF EXISTS "user_progression_profiles_user_id_fkey",
  DROP CONSTRAINT IF EXISTS "user_progression_profiles_stage_id_fkey",
  DROP CONSTRAINT IF EXISTS "user_progression_profiles_institution_id_fkey",
  DROP CONSTRAINT IF EXISTS "user_progression_profiles_programme_id_fkey",
  ADD CONSTRAINT "user_progression_profiles_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id")
    ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "user_progression_profiles_stage_id_fkey"
    FOREIGN KEY ("stage_id") REFERENCES "progression_stages"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "user_progression_profiles_institution_id_fkey"
    FOREIGN KEY ("institution_id") REFERENCES "institutions"("id")
    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "user_progression_profiles_programme_id_fkey"
    FOREIGN KEY ("programme_id") REFERENCES "academic_programmes"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER INDEX IF EXISTS "examination_blueprints_unique_version"
  RENAME TO "examination_blueprints_examination_id_version_key";
