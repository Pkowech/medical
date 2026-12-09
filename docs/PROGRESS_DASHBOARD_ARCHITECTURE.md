# Progress Dashboard Architecture

## Maturity

- **Implemented:** learner-scoped dashboard sections, canonical source boundaries,
  section states, and four-tab navigation.
- **Unit-tested:** mastery evidence mapping, partial dashboard state mapping,
  completed-attempt monthly aggregation, course/flashcard mapping,
  published-course eligibility and batched course aggregation, empty versus
  unavailable course progress, deadline and mastery response validation,
  study-duration filters, seven-day UTC summary validation, study deadline
  normalization/deduplication, learner-scoped activity attribution and bounded
  course filtering, selected-course view-state derivation, independent dashboard
  data options, and filtered export payloads.
- **Integration-tested:** not verified in this run; the two backend endpoint
  lifecycle cases requiring `BACKEND_URL` were skipped. PostgreSQL-backed
  dashboard aggregation was not exercised.
- PostgreSQL integration could not be exercised because `DATABASE_URL` is unset
  and the local Docker daemon is unavailable.
- **Browser-tested:** not verified in this audit. Playwright is available as a
  package, but no running application or browser environment was started for
  route-level desktop/mobile verification.
- **Production-verified:** not verified.

## Views and limitations

- **Overview:** coverage from canonical progress on currently published units,
  topics, and materials; published-topic and unit counts; completed-assessment
  summary; valid persisted study time; flashcard scheduling statistics; and the
  next three deadlines.
  Goals and flashcard operations remain in their owning workspaces. The course
  selector scopes course rows, activity, mastery topics, and deadlines; weighted
  course progress excludes archived and unpublished course enrollments. Archived
  enrollments remain visible as historical rows with progress unavailable.
  Flashcard statistics follow the selected course; all-time study duration and
  the seven-day study-time series remain learner-wide. Courses with no published
  units are shown as empty rather than as zero-percent progress.
- **Insights:** completed persisted `quiz_attempts` grouped by UTC calendar
  month, and the previous seven UTC calendar days of valid completed
  `study_sessions`. Each completed retry counts as a separate assessment
  observation; the monthly sample count is the number of attempts. The summary
  assessment average is attempt-weighted, not an unweighted average of monthly
  averages. Study
  duration is attributed to the UTC end date; a session crossing midnight is
  not split across dates. The assessment selector supports 30-, 90-, and
  365-day windows. Per-month attempt counts are shown alongside scores.
  Weekly session summaries require seven unique, consecutive UTC dates;
  malformed or incomplete rows are surfaced as partial or unavailable.
  Course/path trend points from Rust are not assessment scores.
- **Mastery:** Rust-written BKT values read from `user_skill_states`, mapped
  deterministically through its `skill_id -> topics.id` foreign key. The view
  shows the non-negative attempt count and `lastStateUpdatedAt`. Evidence sufficiency
  is **not calibrated**; no confidence score or fixed attempt threshold is
  claimed. Estimates older than 30 days are marked stale and are not described
  as current. Topic prerequisite relationships are not shown because their
  mapping has not been validated for this dashboard.
- **Activity:** canonical `user_activities`, with up to 20 records per view.
  The selected-course view resolves supported activity sources to courses in
  batched relation reads and scans at most 500 recent records; it reports a
  partial state if that bound is reached before 20 matching records are found.
  Direct course context is accepted only from validated `progress_sync` and
  `material_read` producers; arbitrary activity JSON is not treated as a
  verified course association.
  The activity API still has no pagination, so the page does not claim complete
  history. Activity type, timestamp, and supported learning-object associations
  are displayed; sync state is not reconstructed from metadata.

The page uses separate React Query requests for the dashboard aggregate,
`/blueprint/mastery/me`, and `/flashcards/overview/me`. A mastery or flashcard
failure therefore does not delay or erase available dashboard sections. The
query orchestration is isolated in `useProgressDashboard`; derived display
state is isolated in `progressDashboardViewModel`, with separate header and
Overview presentation components. The legacy `getAllProgressData` service
method continues to fetch all sources by default for existing consumers.

Course progress batches curriculum and progress reads across published
enrollments rather than issuing one set of reads per course. Its denominator
contains only published units, published topics, and published materials under
published units. The dashboard does not calculate current progress for archived
or unpublished courses; archived enrollment rows are retained as history.
Published courses with no eligible units return an empty progress state rather
than a fabricated zero. The separate overall summary also scopes its course
count and weighted progress to active/completed enrollments for published
courses. Enrollments with no published units have an explicit empty state and
are excluded from the weighted average rather than counted as zero progress.
The average uses estimated course hours only when every measurable progress
value and weight is valid and none is unavailable; otherwise it is unavailable
rather than an unweighted substitute.

## Metric ownership

- Curriculum coverage comes from `topic_progress` (Prisma `Progress`) and
  published curriculum structure. Quiz performance does not mark content
  complete.
- Assessment performance and trend points come from completed `quiz_attempts`;
  incomplete attempts are excluded and all completed retries count separately.
- The dashboard's aggregate course-progress figure is weighted by each
  enrolled course's configured `estimatedHours`. It is unavailable when any
  enrolled course lacks a calculable progress value or a positive estimate;
  no equal or arbitrary fallback weights are used.
- Study duration comes only from valid, ended `study_sessions` with
  non-negative persisted duration. Resource-level `topic_progress.timeSpent`,
  activity details, goals, learning-path records, and `analytics_events` are not
  added to session duration.
- BKT estimates are written by Rust to `user_skill_states`; NestJS reads the
  state for display. Missing BKT states are not represented as a zero estimate.
- Flashcard counts come from the authenticated learner's
  `UserFlashcardProgress` records, never BKT state or curriculum completion.
  `notMastered` means all cards outside the configured long-interval mastered
  rule; it is not a scheduling-state classification. Empty-deck average ease
  and interval values are null, and failed requests retain unavailable status
  with null metrics.
- `user_activities` is the canonical user-facing activity/streak projection,
  not the source of quiz score, curriculum completion, or study duration.
- Automatic goal progress is recorded in `learning_goal_progress`; course,
  quiz-attempt, clinical-case-attempt, and scheduled-session events carry stable
  source keys so outbox replays do not count the same activity twice. Failed
  assessment and clinical-case goal synchronization is allowed to fail the
  outbox delivery so it can be retried or dead-lettered. Competency goals keep
  their active lifecycle at 100% until separate competency evidence is recorded;
  their progress-history row therefore remains in progress without a completion
  timestamp.
- `analytics_events` remains historical analytics input, not learning truth.

## Response states and cache behavior

Dashboard sections report `available`, `empty`, `unavailable`, or `partial`;
the aggregate reports `available`, `empty`, `unavailable`, or `partial`. A failed section
query remains unavailable even though its compatibility array field is empty.
The frontend retains independent Mastery and Flashcard responses when the
dashboard aggregator fails and displays section-specific unavailable states.

`ProgressService.getUserOverallProgress` uses a user-scoped Redis key with a
one-hour TTL. The dashboard's other domain queries, `/blueprint/mastery/me`,
and flashcard overview/due reads are database-backed without a shared learner
cache. Rust analytics caches use user-keyed entries; cross-user cache-isolation
integration tests were not run in this audit.

## Learner progress and analytics endpoint ownership

| Endpoint | Owner and authorization | Data/response | Frontend consumer | Compatibility and cache |
| --- | --- | --- | --- | --- |
| `GET /progress/dashboard/me` | Education `ProgressController`; JWT, derives learner from principal | Aggregated section response; `topic_progress`, completed `quiz_attempts`, enrollments, `study_sessions`, `user_activities`, goals/deadlines, badges; optional `courseId` filter uses batched activity attribution | Progress page's dashboard query; compatibility consumers use `progressService.getAllProgressData` | Current dashboard route. The overall-progress subquery may use its per-user, 1-hour cache. Course-filtered activity scans a bounded recent window and can report partial. |
| `GET /progress/me` | Education `ProgressController`; JWT, principal-scoped | `OverallProgressDto` | No direct consumer found | Compatibility self route; overall-progress subquery may use the per-user, 1-hour cache. |
| `GET /progress/activities` | Education `ProgressController`; JWT, principal-scoped | Up to 20 newest `UserActivity` rows with supported relational course/unit/topic attribution | No direct frontend consumer found; the dashboard aggregate uses the same service method | Compatibility recent-history API; no pagination or course query parameter; no endpoint cache. |
| `GET /progress/learning-insights/:userId` | Education `ProgressController`; JWT plus explicit self-or-admin check | Quiz-attempt and activity summary from `AssessmentAnalyticsService` | `aiAnalyticsService.getLearningAnalytics` | Compatibility ID route; service caches under `user-learning:v2:<userId>`. |
| `GET /learning/insights` | No backend route or frontend consumer found | Not implemented | None found | Do not assume it is a supported alias. |
| `GET /analytics/me` | AI Analytics `AnalyticsController`; JWT, principal-scoped | User profile stats plus Rust-backed detailed analytics | No direct consumer found | Compatibility self route; service-level user-keyed analytics caches apply. |
| `GET /analytics/insights/me` | AI Analytics `AnalyticsController`; JWT, principal-scoped | `UserAnalyticsService.getUserInsights` response | No direct consumer found | Compatibility self route; service-level cache behavior applies. |
| `GET /analytics/progress` | AI Analytics `AnalyticsController`; JWT, principal-scoped | Engagement and course summary; session totals and course statistics | `aiAnalyticsService.getProgressData` | Legacy learner analytics route; engagement cache is per-user with a 5-minute TTL. |
| `GET /analytics/metrics` | AI Analytics `AnalyticsController`; JWT plus `RoleGuard` and explicit `Role.admin` | System-wide aggregate metrics | `aiAnalyticsService.getAnalyticsMetrics` | Administrator-only; not a learner Progress data source. |
| `GET /blueprint/mastery/me` | Assessment `BlueprintController`; JWT, principal-scoped | Topic-linked BKT state, observation count, freshness | Progress page's independent mastery query via `getMyMasteryData`; compatibility consumers use `getAllProgressData` | Current learner mastery route; Prisma read, no route cache. |
| `GET /flashcards/overview/me` | Assessment `FlashcardsController`; JWT, principal-scoped | `UserFlashcardProgress` card counts/statistics | Progress page's independent flashcard query via `getMyFlashcardStats`; compatibility consumers use `getAllProgressData` | Current self route; Prisma read, no route cache. |
| `GET /flashcards/due/me` | Assessment `FlashcardsController`; JWT, principal-scoped | Due `UserFlashcardProgress` and flashcard rows | `flashcardApi.getDueCards` | Current self route; Prisma read, no route cache. |

ID-based compatibility routes remain in place. Progress and Analytics ID routes
check that the principal is the requested learner or an explicitly authorized
administrator; Blueprint mastery-by-ID is instructor/admin guarded; flashcard
ID routes permit the principal or explicit admin role. Possession of a user ID
alone does not grant access. `/me` routes use the authenticated principal.
Flashcard `/due/me` and `/overview/me` routes are registered before their
`:userId` counterparts.

## Validation and release limitations

The source establishes the current ownership and response contracts. Focused
Python/TypeScript unit coverage does not establish PostgreSQL-backed
learner-history parity, Redis cross-user isolation, administrator authorization
integration, offline synchronization integration, browser navigation, mobile
layout, or end-to-end accessibility. These remain unverified; do not treat
compilation or unit tests as production verification.
