# Analytics Architecture

## Service boundaries

- NestJS owns authentication, authorization, transactional domain writes,
  data retrieval, response contracts, cache invalidation, and recommendation
  orchestration.
- Rust owns statistical analytics, BKT estimates, knowledge-state updates,
  learning-pattern calculations, and validated predictive calculations.
- PostgreSQL is authoritative for domain facts. Redis caches derived results
  only and cannot replace persisted facts.

## Canonical metrics

| Metric | Authoritative source | Formula |
| --- | --- | --- |
| Curriculum coverage | `topic_progress`, `materials`, `topics`, `units`, `courses` | Published applicable topic or material evidence; units are equally weighted |
| Assessment score | Completed `QuizAttempt` rows | Completed attempt percentage; repeated attempts remain attempt-level evidence |
| Study duration | Valid completed `StudySession` rows | Persisted active duration, excluding paused and invalid time |
| Streak | `UserActivity` UTC projection | Qualifying UTC dates only; current streak ends today or yesterday |
| Topic mastery | `UserSkillState` written by Rust | Rust BKT `p_known`; require sufficient evidence before presentation |

Missing evidence is not zero. Coverage and readiness use explicit missing or
insufficient-evidence states.

## API ownership

- `GET /progress/me`, `/progress/dashboard/me`, and `/progress/activities`
  provide authenticated-user progress and activity.
- `GET /analytics/me` and `/analytics/insights/me` provide learner analytics
  compatibility adapters for the authenticated user.
- `GET /blueprint/mastery/me` provides learner mastery for the current user.
- `/analytics/metrics` and `/admin/system-overview/*` remain administrator-only.
- User-ID routes are compatibility endpoints and continue to enforce
  self-or-administrator access.

## Cache policy

All caches are rebuildable, user-scoped, and invalidated after authoritative
domain writes. Cache failure must not roll back persisted learning facts.
