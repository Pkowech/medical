CREATE TYPE "ExamPaperType" AS ENUM ('cat', 'end_of_semester', 'end_of_year', 'board', 'mock');
CREATE TYPE "ExamPaperStatus" AS ENUM ('draft', 'imported', 'structured', 'topic_mapped', 'under_review', 'approved', 'published', 'withdrawn');
CREATE TYPE "QuestionSourceType" AS ENUM ('instructor_created', 'past_paper_original', 'past_paper_adapted', 'course_aligned_supplement', 'ai_generated');

ALTER TABLE "quiz_questions"
  ADD COLUMN "original_question_number" TEXT,
  ADD COLUMN "section" TEXT,
  ADD COLUMN "source_page" INTEGER,
  ADD COLUMN "marks" DOUBLE PRECISION;

ALTER TABLE "questions"
  ADD COLUMN "source_type" "QuestionSourceType" NOT NULL DEFAULT 'instructor_created',
  ADD COLUMN "source_label" TEXT,
  ADD COLUMN "source_material_id" TEXT,
  ADD COLUMN "source_page" INTEGER,
  ADD COLUMN "original_question_number" TEXT;

CREATE TABLE "exam_papers" (
  "id" TEXT NOT NULL,
  "quiz_id" TEXT NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "paper_type" "ExamPaperType" NOT NULL,
  "course_id" TEXT,
  "unit_id" TEXT,
  "institution_id" TEXT,
  "year_of_study" INTEGER,
  "exam_year" INTEGER NOT NOT NULL,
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

CREATE UNIQUE INDEX "exam_papers_quiz_id_key" ON "exam_papers"("quiz_id");
CREATE INDEX "exam_papers_paper_type_idx" ON "exam_papers"("paper_type");
CREATE INDEX "exam_papers_course_id_idx" ON "exam_papers"("course_id");
CREATE INDEX "exam_papers_unit_id_idx" ON "exam_papers"("unit_id");
CREATE INDEX "exam_papers_institution_id_idx" ON "exam_papers"("institution_id");
CREATE INDEX "exam_papers_exam_year_idx" ON "exam_papers"("exam_year");
CREATE INDEX "exam_papers_status_idx" ON "exam_papers"("status");

ALTER TABLE "exam_papers"
  ADD CONSTRAINT "exam_papers_quiz_id_fkey"
  FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TYPE "AcademicContentEntityType" ADD VALUE IF NOT EXISTS 'question';
ALTER TYPE "AcademicContentEntityType" ADD VALUE IF NOT EXISTS 'quiz';
ALTER TYPE "AcademicContentEntityType" ADD VALUE IF NOT EXISTS 'exam_paper';
