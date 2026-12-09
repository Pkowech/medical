DO $$ BEGIN
  CREATE TYPE "ExamPaperType" AS ENUM ('cat', 'end_of_semester', 'end_of_year', 'board', 'mock');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE "ExamPaperStatus" AS ENUM ('draft', 'imported', 'structured', 'topic_mapped', 'under_review', 'approved', 'published', 'withdrawn');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
DO $$ BEGIN
  CREATE TYPE "QuestionSourceType" AS ENUM ('instructor_created', 'past_paper_original', 'past_paper_adapted', 'course_aligned_supplement', 'ai_generated');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "quiz_questions"
  ADD COLUMN IF NOT EXISTS "original_question_number" TEXT,
  ADD COLUMN IF NOT EXISTS "section" TEXT,
  ADD COLUMN IF NOT EXISTS "source_page" INTEGER,
  ADD COLUMN IF NOT EXISTS "marks" DOUBLE PRECISION;

ALTER TABLE "questions"
  ADD COLUMN IF NOT EXISTS "source_type" "QuestionSourceType" NOT NULL DEFAULT 'instructor_created',
  ADD COLUMN IF NOT EXISTS "source_label" TEXT,
  ADD COLUMN IF NOT EXISTS "source_material_id" TEXT,
  ADD COLUMN IF NOT EXISTS "source_page" INTEGER,
  ADD COLUMN IF NOT EXISTS "original_question_number" TEXT;

CREATE TABLE IF NOT EXISTS "exam_papers" (
  "id" TEXT NOT NULL,
  "quiz_id" TEXT NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "paper_type" "ExamPaperType" NOT NULL,
  "course_id" TEXT,
  "unit_id" TEXT,
  "institution_id" TEXT,
  "year_of_study" INTEGER,
  "exam_year" INTEGER NOT NULL,
  "semester" INTEGER,
  "sequence" VARCHAR(100),
  "duration_minutes" INTEGER,
  "total_marks" DOUBLE PRECISION,
  "status" "ExamPaperStatus" NOT NULL DEFAULT 'draft',
  "source_material_id" TEXT,
  "marking_scheme_id" TEXT,
  "approved_by" TEXT,
  "approved_at" TIMESTAMP(3),
  "withdrawn_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "exam_papers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "exam_papers_quiz_id_key" ON "exam_papers"("quiz_id");
CREATE INDEX IF NOT EXISTS "exam_papers_paper_type_idx" ON "exam_papers"("paper_type");
CREATE INDEX IF NOT EXISTS "exam_papers_course_id_idx" ON "exam_papers"("course_id");
CREATE INDEX IF NOT EXISTS "exam_papers_unit_id_idx" ON "exam_papers"("unit_id");
CREATE INDEX IF NOT EXISTS "exam_papers_institution_id_idx" ON "exam_papers"("institution_id");
CREATE INDEX IF NOT EXISTS "exam_papers_exam_year_idx" ON "exam_papers"("exam_year");
CREATE INDEX IF NOT EXISTS "exam_papers_status_idx" ON "exam_papers"("status");

DO $$ BEGIN
  ALTER TABLE "exam_papers"
    ADD CONSTRAINT "exam_papers_quiz_id_fkey"
    FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE "AcademicContentEntityType" ADD VALUE IF NOT EXISTS 'question';
ALTER TYPE "AcademicContentEntityType" ADD VALUE IF NOT EXISTS 'quiz';
ALTER TYPE "AcademicContentEntityType" ADD VALUE IF NOT EXISTS 'exam_paper';
