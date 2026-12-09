BEGIN;

LOCK TABLE "flashcards" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "flashcard_results" IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE "user_flashcard_progress" IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE flashcard_question_duplicates AS
SELECT id AS duplicate_id, canonical_id
FROM (
  SELECT
    id,
    FIRST_VALUE(id) OVER (
      PARTITION BY question_id
      ORDER BY created_at ASC, id ASC
    ) AS canonical_id,
    ROW_NUMBER() OVER (
      PARTITION BY question_id
      ORDER BY created_at ASC, id ASC
    ) AS duplicate_rank
  FROM flashcards
  WHERE question_id IS NOT NULL
) ranked_cards
WHERE duplicate_rank > 1;

UPDATE flashcard_results AS results
SET flashcard_id = duplicates.canonical_id
FROM flashcard_question_duplicates AS duplicates
WHERE results.flashcard_id = duplicates.duplicate_id;

CREATE TEMP TABLE flashcard_progress_winners AS
SELECT id, canonical_id, duplicate_rank
FROM (
  SELECT
    progress.id,
    COALESCE(duplicates.canonical_id, progress.flashcard_id) AS canonical_id,
    ROW_NUMBER() OVER (
      PARTITION BY
        progress.user_id,
        COALESCE(duplicates.canonical_id, progress.flashcard_id)
      ORDER BY progress.updated_at DESC, progress.created_at DESC, progress.id ASC
    ) AS duplicate_rank
  FROM user_flashcard_progress AS progress
  LEFT JOIN flashcard_question_duplicates AS duplicates
    ON duplicates.duplicate_id = progress.flashcard_id
  WHERE progress.flashcard_id IN (
    SELECT duplicate_id FROM flashcard_question_duplicates
    UNION
    SELECT canonical_id FROM flashcard_question_duplicates
  )
) ranked_progress;

DELETE FROM user_flashcard_progress AS progress
USING flashcard_progress_winners AS winners
WHERE progress.id = winners.id
  AND winners.duplicate_rank > 1;

UPDATE user_flashcard_progress AS progress
SET flashcard_id = winners.canonical_id
FROM flashcard_progress_winners AS winners
WHERE progress.id = winners.id
  AND winners.duplicate_rank = 1
  AND progress.flashcard_id <> winners.canonical_id;

DELETE FROM flashcards AS cards
USING flashcard_question_duplicates AS duplicates
WHERE cards.id = duplicates.duplicate_id;

DROP INDEX IF EXISTS "flashcards_question_id_idx";
CREATE UNIQUE INDEX "flashcards_question_id_key"
  ON "flashcards"("question_id");

COMMIT;
