ALTER TYPE "ProgressStatus" ADD VALUE IF NOT EXISTS 'paused';

ALTER TABLE "learning_path_progress"
ADD COLUMN IF NOT EXISTS "revision" INTEGER NOT NULL DEFAULT 0;
