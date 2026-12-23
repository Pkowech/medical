ALTER TABLE "quiz_questions" ADD COLUMN "question_version_id" TEXT;
CREATE INDEX "quiz_questions_question_version_id_idx" ON "quiz_questions"("question_version_id");
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_question_version_id_fkey" FOREIGN KEY ("question_version_id") REFERENCES "question_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

UPDATE "quiz_questions" qq
SET "question_version_id" = qv.id
FROM "question_versions" qv
WHERE qv."question_id" = qq."question_id"
  AND qv.version = (SELECT MAX(qv2.version) FROM "question_versions" qv2 WHERE qv2."question_id" = qq."question_id");
