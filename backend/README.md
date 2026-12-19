# MedTrack Hub Backend

> Secure, scalable backend for medical education platform built with NestJS

[![Node.js](https://img.shields.io/badge/Node.js-22.23.1-green.svg)](https://nodejs.org/)
[![NestJS](https://img.shields.io/badge/NestJS-11+-red.svg)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5+-blue.svg)](https://typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15+-blue.svg)](https://postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7+-red.svg)](https://redis.io/)
[![Docker](https://img.shields.io/badge/Docker-Ready-blue.svg)](https://docker.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

## 🚀 Features

For a comprehensive overview of the project's features, please refer to the [main README](../../README.md).

## 🛠️ Tech Stack

- **Framework**: NestJS (Node.js)
- **Language**: TypeScript
- **Database**: PostgreSQL with Prisma
- **Cache**: Redis with ioredis
- **Authentication**: JWT with Passport
- **Password Hashing**: Argon2
- **2FA**: Speakeasy (TOTP)
- **File Storage**: AWS S3
- **AI**: Anthropic Claude API
- **Testing**: Jest (Unit, Integration, E2E)
- **Documentation**: Swagger/OpenAPI
- **Validation**: class-validator & class-transformer
- **Rate Limiting**: @nestjs/throttler
- **Health Checks**: @nestjs/terminus
- **Containerization**: Docker

## System architecture

- **Frontend**: Next.js with TypeScript and Tailwind CSS, deployed separately
  from the API.
- **Backend**: NestJS with TypeScript; it serves the versioned `/v1` API and
  owns authentication, application logic, and database access.
- **Analytics**: Rust service, deployed alongside the backend and connected
  privately over gRPC.
- **Database**: PostgreSQL, accessed by the backend through Prisma and by the
  analytics service through SQLx.
- **Authentication**: NextAuth handles the frontend session; the backend
  verifies Google ID tokens and issues the app's access and refresh tokens.

### Recommendation boundary

The `GetUnifiedRecommendations` gRPC contract normalizes personalized learning
paths, collaborative paths, study materials, next steps, and assessments. It
accepts a context, result limit, knowledge gaps, and excluded item IDs. Rust
owns ranking and recommendation logic; NestJS owns authenticated user identity,
cache/deduplication policy, published-path filtering, metadata enrichment, and
API response shaping. NestJS recommendation endpoints should use this contract
rather than duplicate ranking logic in TypeScript. The older context-specific
RPCs remain available for compatibility with external clients.

## 🚀 Quick Start

### Prerequisites
- Node.js 22.23.1
- PostgreSQL 15+
- Redis 7+
- pnpm (recommended) or npm

### Installation

```bash
# Install dependencies
pnpm install

# Copy environment template
cp .env.example .env
# Edit .env with your configuration
```

gRPC TypeScript sources are generated from `../protos/*.proto` by
`pnpm run generate:proto` (also run automatically by `pnpm run build`). The
generated files under `src/generated` are build output; edit the `.proto`
definitions instead. The local `grpc-tools` compiler and its Google protobuf
includes are used, so no system-wide `protoc` or Unix-specific include path is
required.

### Development

```bash
# Start in development mode
pnpm run start:dev

# Start with debug mode
pnpm run start:debug

# Build for production
pnpm run build

# Start production server
pnpm run start:prod
```

### Testing

```bash
# Run unit tests
pnpm run test

# Run e2e tests
pnpm run test:e2e

# Run integration tests
pnpm run test:integration

# Run all tests
pnpm run test:all

# Generate test coverage
pnpm run test:cov
```

## Deployment

### Database bootstrap, backup, and restore

The backend CI workflow applies every checked-in migration to a fresh PostgreSQL
database and compares the resulting schema with `prisma/schema.prisma`. Use
`pnpm prisma migrate deploy` for deployments; do not use `migrate reset` or
`db push` against production.

The demo and development seed scripts are disabled when `NODE_ENV=production`.
Default role and permission records are initialized by the application. For an
initial administrator, start the application in a private environment so role
initialization completes, then run `pnpm admin:bootstrap` with
`ADMIN_BOOTSTRAP_CONFIRM=true`, `ADMIN_BOOTSTRAP_EMAIL`, and
`ADMIN_BOOTSTRAP_PASSWORD` set only in the process environment. The password
must be at least 16 characters. The command creates a new account only; it
never changes an existing account's password or elevates an existing
non-admin. Rotate the bootstrap password after first sign-in.

Before a production migration, take a provider-native snapshot and a logical
backup. For a PostgreSQL logical backup, use a protected shell and a restricted
backup destination:

```bash
pg_dump --format=custom --no-owner --no-acl "$DIRECT_URL" --file medtrack-pre-migration.dump
pg_restore --list medtrack-pre-migration.dump
```

Restore only into a separately verified recovery database, then validate
application health and representative records before considering a
cutover. Prisma migrations are forward-only; rollback a failed deployment with
a tested restore or a reviewed forward-fix migration, not by editing migration
history. Keep database and R2 backups/inventories separate. Do not remove R2
objects during reconciliation unless each object is conclusively matched to a
record or approved for deletion.

The development and demo seeds are not used to load production academic data.
Use the versioned catalogue importer for reviewed course, unit, and topic JSON.
Each file must have `schemaVersion: 1`; provide course `code`, `name`, `title`,
`description`, and `units`, then stable `slug`, `name`, `title`, `description`,
`order`, `estimatedMinutes`, and nested `topics` for each unit. Topics require
the same stable slug, name, description, order, and estimated duration fields.
The importer rejects duplicate slugs/orders and conflicting existing content.
It only creates missing records, never deletes or overwrites records, and new
courses/units remain unpublished pending normal review and publication.

Run the read-only preflight against staging first; it prints record counts and
the SHA-256 of the exact input file:

```bash
pnpm run catalogue:import -- ./reviewed-catalogue.json
```

After review, apply only that exact file in a transaction:

```bash
pnpm run catalogue:import -- ./reviewed-catalogue.json --apply --confirm-sha256=<preflight-sha256>
```

The JSON report lists the number of records to create versus records that
already match the file. Production additionally requires
`CATALOGUE_IMPORT_ALLOW_PRODUCTION=true` in
the protected process environment. Re-run the preflight after any file change,
review the hash and conflict output, and keep the import file and resulting
report with the deployment record. The importer does not publish content or
remove catalogue records; content edits and removals require separately
reviewed changes.

### Deploy backend and Rust analytics together on Render

The [backend Dockerfile](./Dockerfile) builds both services into one image. Its entrypoint applies pending Prisma migrations before starting either service, so production must provide valid `DATABASE_URL` and `DIRECT_URL` values. Configure the Render web service with the repository root (`.`) as its root directory and `backend/Dockerfile` as its Dockerfile path. Set the service environment variables required by the backend and Rust analytics, including `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, and `RUST_ANALYTICS_API_KEY`.

Keep `ENABLE_GRPC=true`. The image starts Rust analytics first and configures the backend to call it at `127.0.0.1:50051`; do not expose port `50051` publicly. Render should route HTTP to the backend on its `PORT`. The frontend can remain on Vercel, and managed database, Redis, and file-storage services can remain external. Configure the same `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in the frontend and backend environments for Google sign-in and personal Drive links.

The Node backend uses up to 3 PostgreSQL connections by default, and Rust analytics uses up to 2. Set `DATABASE_POOL_MAX` and `RUST_ANALYTICS_DB_MAX_CONNECTIONS` to lower or raise these per-process limits according to the database plan's connection cap and the number of running instances. The maximum across this combined service is 5 connections per instance, so account for every running instance and any other app using the same database.

Rust analytics caps active gRPC handlers at 32 per connection by default and sheds excess load with `RESOURCE_EXHAUSTED` instead of building an unbounded queue. The HTTP/2 transport allows up to 512 open streams so requests over the handler limit can receive that explicit status. Set `RUST_ANALYTICS_GRPC_CONCURRENCY_LIMIT` to an integer from 1 to 256 to tune the per-connection cap against the configured database pool and observed backend traffic.

Prisma SQL query logging is disabled by default, including in development. Set `PRISMA_QUERY_LOG=true` temporarily in development when investigating database queries; avoid enabling verbose query logging in production because it can be noisy and may expose query details.

Configure Redis with a single `redis://` or `rediss://` endpoint in `REDIS_URL`, or use `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASSWORD`, and `REDIS_DB`. Sentinel endpoints are not accepted as comma-separated `REDIS_URL` values. The local fallback cache is limited to 10,000 least-recently-used entries and 64 MiB by default; set `REDIS_MEMORY_MAX_ENTRIES` or `REDIS_MEMORY_MAX_BYTES` to adjust those per-process limits. This fallback is process-local and best-effort, not a replacement for shared Redis state.

### Login latency and capacity

The backend exports `medtrack_auth_stage_duration_seconds` with bounded stage and outcome labels. Use its histogram buckets to inspect login p50/p95/p99 in the deployed environment before changing timeout or password-hash settings.

Password verification uses the parameters embedded in each Argon2 hash. Do not lower those parameters to improve latency. Run `pnpm run benchmark:auth-password` from `backend/` to measure a local synthetic baseline; use `AUTH_BENCH_SAMPLES` and `AUTH_BENCH_CONCURRENCY` to set the sample count and concurrency. The benchmark is not a substitute for testing on production-sized hardware.

The default per-process password-verification limit is 2 concurrent operations, with at most 4 queued and a 1.5-second queue wait. Tune `AUTH_MAX_CONCURRENT_PASSWORD_VERIFICATIONS` and `AUTH_PASSWORD_VERIFICATION_QUEUE_TIMEOUT_MS` only against host memory and observed load. Production unsuccessful login attempts are limited to 5 per client IP and normalized login identifier per 15 minutes by default; successful logins do not consume this budget, and `AUTH_LOGIN_RATE_LIMIT_MAX` can adjust the limit. A separate IP-wide API ceiling remains in place. Set `TRUST_PROXY` to the actual trusted proxy chain so rate limiting uses the client address safely. Nest route throttles and authenticated role limits use Redis-backed state when Redis is available; without Redis they fall back to per-process state. The Express limiters remain process-local, so deployments with multiple replicas should also enforce a shared IP-wide rate limit at the trusted gateway. Authenticated requests receive role-specific API limits, with additional auth and medical limits on explicitly categorized controllers.

The PostgreSQL pool remains capped at 3 connections per Node process by default; `DATABASE_POOL_MAX` can override it. Include every backend replica and the Rust service when calculating the database plan's total connection budget.

Authentication and session audit events are written to a PostgreSQL transactional outbox, then materialized by a background worker. Apply the `20261106204500_login_audit_outbox` migration before deploying this code (`pnpm exec prisma migrate deploy` from `backend/`). Audit records may become visible a few seconds after the login response.

### Application outbox

Quiz submission, material upload/access, course and learning-path enrollment,
onboarding completion, and study-session completion write their downstream
events in the same PostgreSQL transaction as the source activity. The worker
retries with exponential backoff, dead-letters after eight failed attempts, and
keeps failed payloads available for replay. It runs independently of Redis.

Apply the current Prisma migrations before deployment. Administrators can
inspect events with `GET /admin/outbox/events?state=pending|processed|failed`
and replay dead-lettered events with `POST /admin/outbox/events/:id/replay`.
Prometheus exposes `application_outbox_events{state="pending|failed|stale"}`;
`stale` counts pending events older than ten minutes. Error details stored in
the outbox are restricted to error class names.

### Production smoke checklist

- Open the signed-out landing page and use the Features and Courses navigation
  links; both should reach their landing-page sections without requiring login.
- Open a protected app page while signed out; confirm it redirects to login and
  returns to the requested page after authentication.
- Check `GET /health` for the backend liveness response and `GET /health/full`
  for database, Redis, memory, and disk status.
- Confirm Google sign-in is configured in both deployments. Test existing-user
  sign-in and new student signup with a verified Google email; new signup must
  require accepting the Terms of Service.
- Check the landing page and chat at 320, 375, 768, and 1280 CSS pixels. In
  chat, verify conversation selection, the mobile back action, long messages,
  and message sending.

### Google Shared Drive course materials

Uploaded course/library files and generated previews use R2 through the S3-compatible adapter by default. Set `MATERIAL_FILE_STORAGE_PROVIDER=local` only for local development. Configure `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` in the backend environment. Profile images use Cloudinary independently; Cloudinary is not used for course files.

Instructors can also attach an existing file from the institution's Shared Drive without copying its bytes into R2. Drive-backed materials are streamed through the authenticated materials preview endpoint; only course creators, assigned instructors, admins, active/completed course enrollees, and active members of an active study group explicitly linked to that course can read them.

To enable Drive-backed materials:

1. Enable the Google Drive API in the institution's Google Cloud project and create a service account.
2. Add the service account email as a **Viewer** of the institution's Shared Drive. Keep instructors as the people who add/manage course files there.
3. Configure these backend secrets in the deployment environment (do not commit service-account credentials):

	- `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON`: the service-account JSON credential object.
	- `GOOGLE_DRIVE_SHARED_DRIVE_ID`: the ID of the Shared Drive used for course materials.

4. Restart the backend. Instructors can then choose **Google Drive** on the material upload page and attach a Shared Drive file URL to a course unit/topic.

Only files in the configured Shared Drive are accepted. PDFs and native Google Docs, Sheets, and Slides are supported; Google-native documents are exported to PDF for the in-app reader. Existing R2 files are unchanged and should not be deleted as part of enabling this integration.

### Personal Google Drive course materials and links

Instructors can choose Google Drive when uploading course materials. MedTrack saves those files in a `MedTrack Course Materials` folder in the instructor's connected personal Drive, stores the Drive file ID and course placement in MedTrack, and streams content through authenticated material endpoints. This avoids copying those uploaded files into R2. Course sharing still follows the material's `shareWithCourse` setting and MedTrack enrollment checks. Deleting a MedTrack-created material also deletes its Drive file when no other material references it.

Users can also link existing personal Drive files or folders without copying them. Linked files are not managed or deleted by MedTrack. Both upload and link flows use the connected account's Drive access; the OAuth request includes `drive.readonly` and `drive.file` so the app can browse files and manage files it creates. Existing users with an earlier read-only connection must reconnect and grant the file-creation permission before uploading.

Configure the shared `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, `GOOGLE_DRIVE_OAUTH_REDIRECT_URI` (the backend callback URL, including `/v1/materials/drive/oauth/callback`), `GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY` (base64-encoded 32-byte key), and `FRONTEND_URL`. Add both the NextAuth callback URL and the exact Drive callback URL to the Google OAuth client's authorized redirect URIs, and enable the Google Drive API. Run the migration that creates `google_drive_connections` before deploying the OAuth flow. Drive uploads use the linked account's available quota and remain subject to Google's limits.

### Password recovery

Account email verification and password recovery require `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_SECURE`, `EMAIL_USER`, `EMAIL_PASSWORD`, and `FRONTEND_URL` to be configured on the backend. `EMAIL_FROM` is optional and defaults to `EMAIL_USER`, which is appropriate for Gmail SMTP. For Gmail, use an App Password with 2-Step Verification enabled; spaces copied from Google's display format are removed by the mailer. Do not use a regular Google account password.

`ENABLE_EMAIL_VERIFICATION` defaults to `true` and prevents password login until the user verifies their email. Signup sends a single-use verification link that expires after 24 hours and does not issue an authenticated session. Signed-out users can request another link from the verification page; the response is generic to avoid disclosing whether an address has an account. Locally, non-production signup continues to auto-verify accounts.

Run the `20261017010000_add_password_reset_tokens` Prisma migration before deploying password recovery. Reset tokens are stored as hashes, expire after 30 minutes, and are single-use; completing a reset revokes the user's active sessions.

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ pnpm install -g mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
