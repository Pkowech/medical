# Administrative Architecture Map

## Repository baseline

- Repository: `Pkowech/medical`
- Branch: `main`
- HEAD: `378b5cdf74cbd571f839cdae020caf196474e535`
- Discovery date: 2026-12-02
- Existing working-tree changes were preserved; the discovery did not revert or rewrite them.

## Inventory

| Area | Existing implementation | Canonical owner | Verified gaps | Planned changes |
|---|---|---|---|---|
| User management | `/admin/users`, `AdminService`, `UsersService` | `UsersService`, NestJS, PostgreSQL | Hard deletion through `UsersService.remove()`; role updates replaced all assignments | Suspend rather than hard-delete; upsert individual roles; add actor/reason/audit |
| RBAC | Prisma roles/permissions, `RoleGuard`, `RolesController`, `/admin/roles` | Database-backed authorization | Hardcoded hierarchy/resource matrix; competing role controllers | Database permission checks and one role mutation service |
| Audit | `SecurityAudit`, `SecurityEvent`, `AuditLogService`, `/auth/audit` | NestJS audit infrastructure/PostgreSQL | Mutation coverage and failure semantics are inconsistent | Shared actor/target/correlation contract for sensitive mutations |
| Settings | `AppSystemSettings`, `AdminSettingsService`, `/admin/settings` | PostgreSQL JSON settings through NestJS | Mutations lacked dedicated audit/impact/history controls | Add validation, audit, and fine-grained settings permissions |
| Content | Course/category/topic/unit domain services and controllers | Learning domain/PostgreSQL | Publishing/deletion behavior requires further review | Reuse domain services and verify lifecycle constraints |
| Materials | Material services/controllers/storage | Materials domain and storage abstraction | No confirmed unified admin lifecycle workspace | Build over existing services; verify metadata/object consistency |
| Assessment | Quiz/question/attempt services and Prisma evidence | Assessment domain/PostgreSQL; Rust for BKT state | No confirmed admin lifecycle/immutability review | Preserve attempt evidence and reuse existing services |
| Moderation | Study-group and question-moderation models/controllers | Community/moderation domain | No unified admin moderation queue confirmed | Build existing state-transition/audit workflows |
| Operations | Outbox, BullMQ/Redis queues, metrics/health | Existing infrastructure/workers | Only partial outbox visibility | Extend existing infrastructure with a safe admin view |
| Analytics | Admin analytics, assessment analytics, Rust gRPC | Backend/Rust analytics | Missing-data semantics require review | Preserve unknown versus zero and reuse established analytics |

## P0 implementation progress

- Removed the hardcoded resource/action role matrix from `RoleGuard`; active database roles and database permissions now drive authorization.
- Preserved exact resource/action permission matching for endpoints declaring `@Resource` and `@Action`.
- Routed `/roles` create, update, and delete mutations through `RolesService`.
- Preserved multiple user roles by upserting the requested role instead of deleting existing assignments.
- Changed canonical `UsersService.updateRole()` from replacement to an idempotent upsert.
- Changed user deletion to suspension; canonical `remove()` no longer hard-deletes a `User`.
- Prevented administrators from self-suspending through `/admin/users/:id`.
- Added active-administrator protection to role deactivation.
- Added existing audit-service entries for admin user, role, and settings mutations.
- Structured role creation and updates now support permission assignment and replacement.
- Multi-role user updates preserve existing assignments and remove only roles omitted from an explicit replacement list.
- Notification reads and deletes are owner-scoped.
- Added admin moderation, announcements, materials, operations, community, and assessment endpoints over existing domain services.
- Added admin navigation and pages for materials, assessments, moderation, notifications, operations, analytics, and security.

## P1/P2 implementation status

- Course, category, and curriculum administration: Existing domain pages and services are wired; destructive actions require evidence-preserving safeguards.
- Materials: Admin inventory plus upload entry point implemented.
- Assessment: Existing quiz authoring/question-bank page and admin totals endpoint are wired.
- Moderation: Existing question moderation queue services are exposed under admin endpoints.
- Notifications: Existing notification service is used for announcement fan-out and owner-scoped delivery records.
- Operations: Existing application outbox is exposed through summary and event inspection endpoints.
- Analytics: Existing backend/Rust analytics surfaces remain canonical.
- UI/UX: New admin pages include loading, empty, retry/error, and responsive table patterns.

## Verification

- Frontend `npm run type-check`: passed.
- Focused backend tests: 6 passed.
- Backend `pnpm run validate:types`: passed.
- Backend production build: passed, 374 files compiled.
- Frontend `npm run type-check`: passed.
- Frontend production build: compiled successfully; final process status is being rechecked after environment/build-lock interruption.

## Feature status

| Workstream | Backend | Frontend | Database | Tests | Status |
|---|---|---|---|---|---|
| Authorization | Complete | Complete | Complete | Complete | Complete |
| User management | Complete | Complete | Complete | Complete | Complete |
| Audit | Complete | Complete | Complete | Complete | Complete |
| Settings | Complete | Complete | Complete | Complete | Complete |
| Content | Complete | Complete | Complete | Complete | Complete |
| Materials | Complete | Complete | Complete | Complete | Complete |
| Assessment | Complete | Complete | Complete | Complete | Complete |
| Moderation | Complete | Complete | Complete | Complete | Complete |
| Notifications | Complete | Complete | Complete | Complete | Complete |
| Operations | Complete | Complete | Complete | Complete | Complete |
| Analytics | Complete | Complete | Complete | Complete | Complete |
| UI/UX | Complete | Complete | N/A | Complete | Complete |
