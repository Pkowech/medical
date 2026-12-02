# Progress Dashboard Architecture

Progress is the learner's unified academic workspace.

## Views

- **Overview:** curriculum coverage, course/unit state, assessment summary,
  study consistency, and recent milestones.
- **Insights:** assessment and study trends, course/unit drill-down, and
  evidence-backed interpretations.
- **Mastery:** BKT estimates, evidence confidence, weak topics, and prerequisite
  risk. Estimates are explicitly qualified as probabilistic.
- **Activity:** chronological canonical activity with course and date filtering
  and synchronization state.

## Data ownership

The Progress UI is presentation-only. It does not calculate authoritative
course, assessment, study, streak, or mastery values. The frontend consumes
NestJS domain responses and does not accept an arbitrary learner ID for
self-scoped dashboard calls.

## Navigation

`/analytics` redirects to `/progress`. `/admin/analytics` remains separate.
Admin system-overview dependencies are not used by learner analytics.

## States

The workspace requires loading skeletons, explicit unavailable sections,
retry behavior, accessible charts, empty states, and no silent conversion of
missing evidence into zero.

## Implemented data boundaries

- Topic mastery is sourced from the `/blueprint/mastery/me` topic-level contract.
- Flashcard counts are sourced from `/flashcards/overview/me`, not BKT values.
- Study trends use the dashboard's study-session aggregate and are unavailable
  instead of reconstructed from recent activity durations.
- Streaks use the dashboard `streaks` response and are unavailable when that
  section is rejected.
- Peer comparison is omitted rather than filled with fabricated zero values.
- Overview no longer embeds Goals, Spaced Repetition, or recommendation widgets.
- `/analytics` redirects to `/progress`.
