# Krikbuzz deployment readiness

This document prepares deployment settings; it does not deploy or change database state.

## Backend on Linux

Use a Linux Node.js 26 runtime and set the service working directory to `apps/server`.

```sh
npm ci
npm run build
npm run start
```

`build` generates the checked-in custom-path Prisma client for the build platform. Prisma CLI configuration reads `DIRECT_URL` during generation, so provide it as a protected build environment variable. Provide these protected runtime variables as well:

- `NODE_ENV=production`
- `PORT` (usually supplied by the host)
- `JWT_SECRET` (at least 32 characters)
- `DATABASE_URL` (Supabase pooled runtime connection)
- `DIRECT_URL` (Supabase direct connection; required by validated server configuration and Prisma CLI)
- `CORS_ORIGINS` (comma-separated exact HTTPS browser origins, with no paths or trailing slash)
- `GEMINI_API_KEY` (optional; without it, moderation uses local rules, commentary uses grounded fallback lines, common score/top-scorer/top-wicket-taker questions are answered from stored facts, unsupported Ask questions return the fixed refusal, and other provider-dependent Ask questions are unavailable)
- Optional tuning: `GEMINI_MODERATION_MODEL`, `AI_MODERATION_TIMEOUT_MS`, `AI_COMMENTARY_CONCURRENCY`, `AI_COMMENTARY_POLL_MS`, `AI_COMMENTARY_MAX_ATTEMPTS`, `DEMO_DELIVERY_DELAY_MS`

Do not put secrets in Vercel variables, source files, build output or logs. Keep the pooled and direct Supabase URLs in the backend host only. Do not run migrations from multiple replicas; run `npm run prisma:migrate:deploy` once as a release job after reviewing the pending SQL. Never use `db push` or reset in production.

### Provision the operator account

Public signup always creates a `FAN`; it cannot assign `ADMIN`. To provision the single operator account, run this command from `apps/server` in an authorized environment with `DATABASE_URL` configured and the following secrets supplied through the host's protected environment or a temporary local shell environment:

- `ADMIN_EMAIL`
- `ADMIN_PASSWORD` (12–72 UTF-8 bytes)
- Optional `ADMIN_NAME` (defaults to `Krikbuzz Admin`)

Then run `npm run provision:admin`. The command hashes the password with bcrypt and prints no credential values. It creates the account or promotes/resets the account matching `ADMIN_EMAIL` to `ADMIN` using the supplied password; verify the address carefully and run it only when intentionally provisioning or rotating that account. Remove the temporary `ADMIN_*` variables after use. Never put them in source control, Vercel frontend settings, or logs.

Health checks:

- `GET /api/health` checks that Express responds.
- `GET /api/health/db` checks Prisma/database availability.

Use `/api/health/db` as readiness only after confirming the selected Linux host can establish the configured Supabase connection. The simulator and commentary worker are process-local; run one backend instance for this MVP. Multi-instance WebSocket fanout is not implemented.

## Frontend on Vercel

Use the repository root as the Vercel project root. `vercel.json` installs the root npm workspace dependencies, builds the `web` workspace, outputs `apps/web/dist`, and rewrites client routes such as `/matches/...` to the Vite entry point. Set:

- `VITE_API_URL=https://<backend-host>` (no trailing slash)

The frontend derives `wss:` from an HTTPS API URL. The configured backend `CORS_ORIGINS` must include the exact Vercel production origin and any preview origins that should access the API. Prefer a deliberate preview allowlist over a wildcard.

## Smoke checks after deployment

1. Request `/api/health` and `/api/health/db`; expect HTTP 200 from both.
2. Request `/api/matches`, open a returned ID at `/api/matches/:id`, and check `/api/series`, `/api/teams`, and `/api/players`.
3. Open the frontend in a private browser session, verify API requests and a `wss:` match subscription, then exercise authenticated prediction/chat/Ask routes with test accounts.
4. Check server logs for simulator ownership and tick errors. Do not treat a healthy HTTP server as proof that the database, Gemini, predictions, or chat are healthy.

## Current release limits

- Linux runtime and production host integration have not been verified from this workspace.
- The previous Windows full-server run failed at Prisma TLS initialization, even though a standalone query using the same configured environment succeeded. This release checklist does not treat Windows evidence as Linux evidence.
- Gemini provider success has not been confirmed in this workspace; distinguish `GEMINI` from `LOCAL_FALLBACK` in tests/logged application records.
- WebSocket fanout and demo simulator ownership are process-local. One backend instance is required until shared pub/sub and a production ownership design are added.
- Batting and bowling figures in the Match Centre are calculated from persisted delivery events; current and non-striker identities appear once they are referenced by a persisted event.
