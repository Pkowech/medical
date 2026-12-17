ALTER TABLE "prediction_validations"
    ADD COLUMN "outcome_attempt_id" TEXT,
    ADD COLUMN "actual_passed" BOOLEAN,
    ADD COLUMN "actual_outcome_date" TIMESTAMP(3);

CREATE UNIQUE INDEX "prediction_validations_outcome_attempt_id_key"
    ON "prediction_validations"("outcome_attempt_id");
