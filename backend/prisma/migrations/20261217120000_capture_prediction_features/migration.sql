ALTER TABLE "prediction_validations"
    ADD COLUMN "feature_snapshot" JSONB,
    ADD COLUMN "feature_schema_version" VARCHAR(80);
