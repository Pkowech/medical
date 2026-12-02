# Analytics Validation

## Existing validation

The repository includes calculation-level unit tests and integration contracts
for course progress, study sessions, streak activity, quiz replay, mastery
projection, learning goals, learning paths, prediction validation, blueprint
readiness, offline progress, and authorization behavior.

## Required remaining validation

- PostgreSQL-backed fixtures for a complete learner history.
- Cross-service NestJS/Rust course and unit parity against deployed schema.
- Authorization tests for student, instructor, moderator, and administrator
  routes.
- Redis cache isolation and rebuild tests.
- Database-backed study and assessment aggregation tests.
- Browser loading, empty, error, redirect, accessibility, and mobile tests.

## Current audit additions

- The focused Progress contract suite now distinguishes mastery states
  (`no_evidence`, `not_calibrated`, stale, and current) and verifies learner
  principal derivation for `/blueprint/mastery/me`.
- The dashboard partial-response contract is unit-tested for unavailable,
  empty, and available sections.
- Valid persisted study-session duration is enforced as non-negative; paused
  time and negative or missing client durations are excluded.
- The Progress export payload helper is payload-tested for partial/unavailable
  state, versioning, learner-facing fields, and absence of peer/admin/identity
  payloads.

## Readiness limitations

Blueprint readiness is a weighted assessment-evidence score. It is not an
examination-pass probability and must not be displayed as one. Missing and
insufficient evidence are explicit states, and the existing implementation
still requires broader database-backed validation before production release.

## Progress regression coverage

Static and unit-contract tests cover removal of mastery-to-flashcard
contamination, removal of activity-duration study-trend reconstruction,
peer-fallback removal, and the versioned Progress export envelope. Database
integration coverage remains required for live dashboard partial responses,
session totals, flashcard records, and cross-user authorization.
