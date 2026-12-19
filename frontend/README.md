# MedTrack Hub Frontend

> Modern medical education platform frontend built with Next.js 14, TypeScript, and Tailwind CSS.

[![Next.js](https://img.shields.io/badge/Next.js-14+-black.svg)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5+-blue.svg)](https://typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-3+-cyan.svg)](https://tailwindcss.com/)
[![shadcn/ui](https://img.shields.io/badge/shadcn/ui-Latest-purple.svg)](https://ui.shadcn.com/)

## Quick Start

First, install dependencies:

```bash
pnpm install
```

Then, run the development server:

```bash
pnpm dev
```

The application will be available at [http://localhost:3000](http://localhost:3000).

## Features

For a comprehensive overview of the project's features, please refer to the [main README](../../README.md).

## Project Structure

```
frontend/
├── src/
│   ├── app/              # App Router pages
│   ├── core/             # Core layout elements and providers
│   ├── features/         # Domain-driven features (dashboards, etc.)
│   ├── shared/           # Generic reusable components and hooks
│   ├── types/           # TypeScript definitions
│   └── lib/             # Utilities and configurations
├── public/              # Static assets
└── styles/             # Global styles
```

## Naming Conventions

To maintain architectural consistency, the following naming standards are enforced:

- **Files & Directories**: Use `kebab-case` for all filenames (e.g., `medical-education-dashboard.tsx`, `study-session.tsx`).
- **Components**: Exported React components should use `PascalCase` matching their purpose.
- **Interfaces**: Domain interfaces should use `PascalCase` and reside in `shared/types` or local feature `types` directories.

## Development

```bash
# Run with hot reload
pnpm dev

# Run type checking
pnpm type-check

# Run tests
pnpm test

# Build for production
pnpm build
```

## Environment Variables

Create a `.env.local` file:

```bash
BACKEND_URL=http://localhost:3002
AUTH_BACKEND_TIMEOUT_MS=30000
NEXT_PUBLIC_ANALYTICS_URL=http://localhost:5000
NEXT_PUBLIC_CLAUDE_API_KEY=your_claude_api_key
```

`AUTH_BACKEND_TIMEOUT_MS` defaults to 30000 and must be between 1000 and 30000. This allows a sleeping backend time to wake before login is reported as unconfirmed; aborting the frontend request does not cancel work already running in the backend.

The browser sends API requests to the same-origin `/api/backend` proxy. For Vercel, set the server-only backend URL to `https://medtrackhubackend.onrender.com` and redeploy. Do not expose this value as a `NEXT_PUBLIC_*` variable. Configure these NextAuth variables for the Production environment as well:

```bash
BACKEND_URL=https://medtrackhubbackend.onrender.com
NEXTAUTH_URL=https://medical-two-eosin.vercel.app
NEXTAUTH_SECRET=<stable-random-secret>
```

`NEXTAUTH_SECRET` must be the same stable value across deployments. Generate it
with a password manager or a cryptographically secure random generator, and
store it only in Vercel Environment Variables. Do not commit production values
to source files.

Google sign-in and personal Drive links use the same OAuth client. Configure
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in both the frontend's server-side
environment and the backend environment. The backend uses the client ID to
verify sign-in tokens and the client ID/secret for personal Drive OAuth.
Configure the NextAuth callback URL
(`https://<frontend-host>/api/auth/callback/google`) and the backend Drive
callback URL in that client's authorized redirect URIs. Keep the client secret
and all production values out of source control.

## Learn More

- [Project Documentation](../docs/)
- [API Documentation](../docs/api/)
- [Contributing Guide](../docs/CONTRIBUTING.md)
## Progressive Web App and offline behavior

Storage boundary: instructor course-material uploads can be saved in the
instructor's connected Google Drive under `MedTrack Course Materials`; MedTrack
stores the Drive reference and applies course-enrollment checks when learners
open the file. This avoids copying those uploaded files into R2 but uses the
linked account's available Drive quota. Existing Drive files can also be linked
without copying or transferring ownership. Student-owned files remain in the
student's Drive and are linked privately; that does not share them with
classmates. Drive uploads require the instructor to connect or reauthorize
Google Drive with file-creation permission. App-managed material deletion removes
the Drive file only when no other material references it. Only course
instructors and admins can share materials with an enrolled class.

The production service worker caches versioned Next.js static assets and selected
same-origin public image, icon, and font files. API routes, App Router documents,
RSC payloads, and navigations are network-only so authenticated HTML and mutations
are not persisted in Cache Storage. On activation, the worker deletes legacy
`medtrack-rsc-v1` / `medtrack-pages-v1` caches if they still exist. If a navigation
cannot be loaded while offline, the service worker serves `public/offline.html`.

Students can explicitly download a topic's authorized PDF previews and practice
quiz content from its topic page. These downloads are stored per user in the
`medical-education-db` IndexedDB database; they are not copied back to Drive or
shared with other students. Topic downloads expire after 30 days and access is
rechecked when the student reconnects. PDFs and saved quizzes are available from
the topic page or the Offline downloads page; the standalone
`public/offline.html` fallback also lists saved topics when the app cannot load.

Separately, opening a topic while online starts a temporary background cache of
its PDFs and practice quiz to help with short connection interruptions. The
topic page indicates whether preparation is complete or partial. This temporary
copy is removed when the student leaves the topic; it is not listed as a saved
download. Students should use Download for offline when they need the topic to
remain available later. Content that has not finished caching cannot be read
offline, and non-PDF materials and video streams are not included. Temporary
copies also expire after 24 hours if the browser closes before cleanup runs.

Offline quiz attempts are provisional formative practice. They are queued in
IndexedDB and sent through the same-origin `/api/backend` proxy when connectivity
returns. The server validates the submitted questions and options against the
current topic, calculates the score, and stores the attempt idempotently.
Validated offline attempts do not count toward mastery or unlocks. Temporary
failures are retried, and failed attempts can be retried from Offline downloads.
High-stakes unit quiz submissions (`/quizzes/submit`) are never queued offline.

When a queueable mutation fails due to network or a transient server error, the
API client stores it in the outbox and rejects with `OfflineQueuedError` so the
UI does not treat the write as committed. Use `isOfflineQueuedError()` for
queued toasts. Queue allowlist and retry backoff live in
`src/lib/core/offline/offlineQueueShared.js` and are shared with the service
worker.

Signing out clears that user's local offline study cache
(`medical-education-db`) and unit-quiz drafts (`medical-quiz-db`), including
unsynced practice attempts, to avoid leaving personal study data on a shared
device. Browser storage is not a secure vault against someone with access to the
device. Existing progress records in `medtrackhub-offline-progress` are copied to
the unified queue during app startup, then removed from the legacy queue only
after the copy succeeds.

The service worker is registered by the root application component. When a new
worker is waiting, the app shows an update prompt when
`NEXT_PUBLIC_ENABLE_APP_UPDATE_BANNER=true`; otherwise it activates automatically
and reloads the open app. Browser Background Sync flushes the IndexedDB queue
when available, with foreground online/visibility sync as the fallback. Flush
probes `/api/connectivity` instead of trusting `navigator.onLine` alone, and
persists the last successful sync time in IndexedDB. Install also requests
persistent storage from the OS on the user gesture.

Transient outbox failures remain queued and retry with exponential backoff (up
to one hour when the server supplies `Retry-After`); permanent client errors
remain available for review and manual retry. To enable device push, configure
`WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, and
`WEB_PUSH_VAPID_SUBJECT` on the backend. Generate a stable VAPID key pair with
`pnpm exec web-push generate-vapid-keys` and keep the private key secret.
Users enable push per device from Settings; their browser must support service
workers and Push, and iPhone/iPad users must first install MedTrack on the Home
Screen.
