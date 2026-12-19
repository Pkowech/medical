-- AddForeignKey
ALTER TABLE "exam_papers" ADD CONSTRAINT "exam_papers_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
