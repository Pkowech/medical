ALTER TABLE "flashcards"
ADD COLUMN "content_hash" TEXT;

CREATE UNIQUE INDEX "flashcards_content_hash_key"
ON "flashcards"("content_hash");

CREATE INDEX "user_flashcard_progress_user_id_next_review_id_idx"
ON "user_flashcard_progress"("user_id", "next_review", "id");
