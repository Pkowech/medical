ALTER TABLE "study_groups"
ADD COLUMN "next_meeting" TIMESTAMP(3);

CREATE INDEX "study_groups_next_meeting_idx"
ON "study_groups"("next_meeting");
