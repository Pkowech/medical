CREATE TABLE IF NOT EXISTS "academic_plan_approvals" (
  "id" TEXT NOT NULL,
  "proposal_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "scope_type" TEXT NOT NULL,
  "scope_id" TEXT NOT NOT NULL,
  "items_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "result" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "academic_plan_approvals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "academic_plan_approvals_proposal_id_key"
ON "academic_plan_approvals"("proposal_id");
CREATE INDEX IF NOT EXISTS "academic_plan_approvals_user_id_idx"
ON "academic_plan_approvals"("user_id");

DO $$ BEGIN
  ALTER TABLE "academic_plan_approvals"
    ADD CONSTRAINT "academic_plan_approvals_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
