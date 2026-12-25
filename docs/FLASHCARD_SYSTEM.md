# Flashcard system

## Scheduling algorithms

Each learner has a `spacedRepetition` preference containing an algorithm and an
IANA time zone. SM-2 is the default; FSRS is available through `ts-fsrs`.

- **SM-2** updates ease with
  `EF' = max(1.3, EF + 0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))`.
  A quality below 3 resets repetitions and the correct streak and schedules a
  one-day interval. Successful reviews use 1 day, then 6 days, then the previous
  interval multiplied by the updated ease factor.
- **FSRS** delegates scheduling to `ts-fsrs`. UI ratings map to Again (quality
  1/2), Hard (3), Good (4), and Easy (5). The current buttons offer quality
  1, 3, 4, and 5.
- Both algorithms use the learner's configured time zone for due dates.
  Day-long intervals land at the configured local due time; sub-day FSRS
  learning steps keep the timestamp calculated by `ts-fsrs`. The algorithm and
  time zone are read from the authenticated user's saved preferences for every
  review.

## Data and request flow

1. The authenticated frontend calls the flashcard API through the shared API
   client. `/flashcards` loads overview statistics and enrolled-unit summaries
   in a single batched query; `/flashcards/all` resolves through the `[id]`
   study route and renders the review session.
2. Due cards are returned in keyset pages of at most 100 items, ordered by due
   time and progress ID. The default page is 50. The course/unit/topic overview
   is aggregated in one database query per batch of at most 100 scopes.
3. A flashcard is shared content, optionally linked to one question. A unique
   question link prevents duplicate base cards when the same question is saved
   more than once. Standalone content has a stable unique hash so repeated
   creates/sync retries reuse the same card. `UserFlashcardProgress` stores
   per-learner scheduling state with a unique `(userId, flashcardId)` constraint.
4. A review update is transactional: it checks ownership, enforces the
   idempotency key, updates scheduling state, records a `FlashcardResult`, and
   writes a `FLASHCARD_REVIEW` activity. A concurrent progress update fails
   with a conflict rather than silently overwriting newer progress. The due
   card Redis key is invalidated after a successful update.
5. Overview statistics power both flashcard decks and the progress dashboard.
   At-risk topics come from assessment analytics. A scheduled notification
   task groups due cards and sends opt-in reminders through the notifications
   service.
6. Quiz feedback can save a question as a flashcard. The offline fallback page
   stores downloaded topic material and provisional practice attempts; it does
   not implement flashcard scheduling or synchronize flashcard reviews.

## Operational boundaries

- Due-card pages are bounded and indexed by learner, due time, and progress ID.
  Database-backed load testing is still required for the target deployment
  volume.
- The legacy `/flashcards/sync/:userId` endpoint is not used by the current
  frontend. It now validates batches of at most 100 cards, applies each batch
  transactionally, and only accepts card content. Review progress remains
  server-owned; clients sending scheduling fields receive a validation error.
  Offline flashcard review sync is not implemented. A future client should
  submit review events for server-side scheduling.
- Review-session completion no longer accepts or exposes client-supplied
  counters; old counter columns remain for compatibility and must not be
  treated as authoritative.
- Algorithm changes affect future scheduling. FSRS state is stored separately
  from the SM-2 fields; switching algorithms does not preserve equivalent
  model-specific memory.
