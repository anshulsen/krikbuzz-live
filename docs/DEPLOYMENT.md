# Krikbuzz deployment

This document describes the current Vercel, Azure App Service, and Supabase deployment setup. It does not deploy the application or change database state.

## Backend on Azure App Service

The backend runs on the Linux Node.js 26 App Service `krikbuzz-live-c7e3f771`. The Azure GitHub Actions workflow packages and deploys the backend after successful CI on a push to `main`; manual deployments are restricted to `main`. It uses GitHub OIDC and does not run migrations or administrator provisioning. Set the App Service startup command to `npm start` and configure:

- `NODE_ENV=production`
- `PORT` (the port App Service routes to; the application defaults to 5000 if unset)
- `JWT_SECRET` (at least 32 characters)
- `DATABASE_URL` (Supabase pooled runtime connection)
- `DIRECT_URL` (Supabase direct connection for Prisma CLI operations)
- `CORS_ORIGINS` (comma-separated exact HTTPS Vercel origins, without paths or trailing slashes)
- `GEMINI_API_KEY` (optional)

Optional tuning variables include `GEMINI_MODERATION_MODEL`, `AI_MODERATION_TIMEOUT_MS`, `AI_COMMENTARY_CONCURRENCY`, `AI_COMMENTARY_POLL_MS`, `AI_COMMENTARY_MAX_ATTEMPTS`, and `DEMO_DELIVERY_DELAY_MS`.

Keep secrets and database URLs in the backend host configuration only. Never put them in Vercel settings, source files, build output, or logs. Enable WebSockets and Always On, and keep one backend instance: the match hub and simulator are process-local. Apply schema changes only through the reviewed Prisma migration process; do not run migrations automatically at startup or reset/push the production database.

The backend build generates Prisma Client and packages its platform query engine. `GET /api/health` checks the HTTP service; `GET /api/health/db` checks Prisma/database availability. A healthy HTTP response alone does not prove database readiness.

### Provision the operator account

Public signup always creates a `FAN`; it cannot assign `ADMIN`. To provision the operator account, run `npm run provision:admin` from `apps/server` in an authorized environment with `DATABASE_URL` and these protected variables configured:

- `ADMIN_EMAIL`
- `ADMIN_PASSWORD` (12–72 UTF-8 bytes)
- Optional `ADMIN_NAME` (defaults to `Krikbuzz Admin`)

The command hashes the password with bcrypt and prints no credential values. It creates the account or promotes/resets the account matching `ADMIN_EMAIL` to `ADMIN`; verify the address carefully and run it only when intentionally provisioning or rotating that account. Remove temporary `ADMIN_*` variables after use.

## Frontend on Vercel

Use the repository root as the Vercel project root. `vercel.json` installs the root npm workspace dependencies, builds the `web` workspace, publishes `apps/web/dist`, and rewrites client routes to the Vite entry point. Set this Vercel project variable:

- `VITE_API_URL=https://<backend-host>` (no trailing slash)

The frontend derives `wss:` from an HTTPS API URL. Configure the backend's `CORS_ORIGINS` with the exact Vercel production origin and only the preview origins that should access the API. Prefer an explicit preview allowlist over a wildcard.

Keep Vercel Git integration as the frontend deployment mechanism; no Vercel deployment action or credentials are used in GitHub Actions.

## GitHub Actions

`.github/workflows/ci.yml` runs for pull requests targeting `main`, pushes to `main`, and manual dispatches. It checks whitespace, runs backend and frontend tests, validates the Prisma schema, runs the frontend lint and production builds, and validates `vercel.json`. CI uses placeholder localhost PostgreSQL URLs only for Prisma CLI configuration; it does not connect to Supabase or require production credentials.

`.github/workflows/main_krikbuzz-live-c7e3f771.yml` deploys the backend to Azure after successful push-triggered CI on `main`. It validates the CI result and tested commit before packaging that commit. Its manual dispatch is restricted to `main` and runs the frontend checks before deployment. The workflow uses GitHub OIDC for Azure authentication; do not add publish profiles or credential values to the repository. Keep the Azure federated identity restricted to this repository and the intended `main` branch.

Configure branch protection for `main` to require pull requests and the CI checks (`Git whitespace check`, `Backend tests and build`, and `Frontend tests and production build`), and block force pushes and deletion. Verify the Azure OIDC federation and Vercel Git integration in their respective service settings.

## Smoke checks after deployment

1. Request `/api/health` and `/api/health/db`; expect HTTP 200 from both.
2. Request `/api/matches`, open a returned ID at `/api/matches/:id`, and check `/api/series`, `/api/teams`, and `/api/players`.
3. Open the frontend in a private browser session, verify API requests and a `wss:` match subscription, then exercise authenticated prediction/chat/Ask routes with test accounts.
4. If a check fails, inspect the specific GitHub Actions step and Azure App Service **Log stream**. Never share database URLs, tokens, or other secret values.

## Operational limits

- Confirm deployment and production health in Azure and Vercel; a successful local build is not proof of production health.
- Gemini provider success must be distinguished from `LOCAL_FALLBACK` behavior.
- WebSocket fanout and demo simulator ownership are process-local. One backend instance is required until shared pub/sub and a production ownership design are added.
