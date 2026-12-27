# Krikbuzz deployment readiness

This document prepares deployment settings; it does not deploy or change database state.

## Backend on Linux

The existing EC2 production runtime is reported as Linux Node.js 22.24.0. The deployment workflow must pass its Node 22.24.0 backend test/validate/build gate before deploying; it does not upgrade the host runtime. Set the service working directory to `apps/server`.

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

## GitHub Actions CI/CD status

### CI

`.github/workflows/ci.yml` runs for pull requests targeting `main`, pushes to `main`, and manual `workflow_dispatch` runs. It checks changed-line whitespace, installs dependencies from the root and server lockfiles, runs backend and frontend tests, runs the existing frontend lint script, validates the Prisma schema, and runs both production builds (including TypeScript checks) plus JSON parsing of `vercel.json`. CI uses placeholder localhost PostgreSQL URLs only for Prisma CLI configuration; it does not connect to a database or require production credentials. Gemini is not required.

To run CI manually, open **Actions > CI > Run workflow** in GitHub and select the intended branch. Runs are read-only and do not deploy. CI requires no GitHub Actions secrets.

### Frontend deployment

No Vercel deployment action or Vercel credentials are used in GitHub Actions. The owner confirms Vercel Git integration already deploys this repository; keep it as the only frontend deployment mechanism. In Vercel, verify **Project Settings > Git** points to this repository with `main` as the production branch and production deployments enabled. If the project is connected to this GitHub repository and production branch `main`, keep that integration as the single automatic production deployment path; do not add a second GitHub Actions deployment. If it is not connected, configure the existing Vercel Git integration or approve a separate deployment design first.

The Vercel project setting `VITE_API_URL` is required by the frontend build/runtime configuration, but it is not a GitHub Actions secret. Set it in Vercel for the appropriate environments. `GEMINI_API_KEY` is optional and belongs only in the protected backend runtime environment; it is not required by CI or the frontend.

### Backend deployment

`.github/workflows/deploy-backend.yml` is prepared for automatic deployment after a successful CI run caused by a push to `main`. It first runs backend tests/build on Node 22.24.0, then uses a persistent repository self-hosted runner labelled `krikbuzz-production`. Deployment is skipped for failed CI, PR CI, manual CI, or a stale CI commit. It verifies the expected checkout, clean Git state, PM2 process count/mode/cwd/shutdown timeout, and health URL before changing the deployed checkout. It installs the backend using `apps/server/package-lock.json`, builds (which runs Prisma generation and TypeScript), stops the one PM2 process, checks out the CI-tested SHA, restarts `krikbuzz-api`, and checks both health endpoints. A failed deployment attempts to restore the previous checkout, rebuild, restart, and check health. It never runs migrations or admin provisioning and does not print PM2 environment data or `.env` contents.

**Node 22 vs 26:** Existing production is reported as Node 22.24.0, while current CI runs Node 26 and earlier deployment guidance requested Node 26. The locked Prisma packages require Node `>=18.18`; the locked frontend Vite requires `^20.19.0 || >=22.12.0`. Node 22.24.0 meets those declared minima, but the existing successful CI run tested Node 26 only. The deployment workflow therefore includes a Node 22.24.0 backend test/validate/build gate before touching EC2; the first such gate must pass before deployment can proceed. The runner preflight also requires its noninteractive Node version to be exactly `v22.24.0`; it does not upgrade Node.

This is a single-instance in-place deployment. The workflow stops the existing PM2 process before `npm ci` and build so dependencies are not replaced underneath the live process. This creates a planned service/WebSocket interruption while the new build is prepared; clients must reconnect and replay persisted balls. The app handles SIGINT/SIGTERM and stops its simulator lease, commentary worker, and Prisma connection. PM2 must have `kill_timeout >= 10000` ms; the workflow fails closed if its process metadata does not show that value. PM2 settings and Linux production shutdown behavior must be verified before enabling the runner. PM2 logs are not flushed or overwritten. Automatic rollback is best effort; if rollback health checks fail, inspect the workflow result and PM2 logs, then restore service manually.

### Azure App Service deployment

`.github/workflows/main_krikbuzz-live-c7e3f771.yml` deploys the Linux Node.js 26 App Service only after the existing `CI` workflow completes successfully for a push to `main` in this repository. It validates the upstream workflow name, conclusion, event, branch, repository, and exact tested SHA, then checks out and packages that same SHA. Manual dispatch is restricted to `main` and runs the backend checks plus the existing CI frontend tests, lint, Vercel JSON validation, production build, and commit whitespace check before deployment. A serialized pre-deploy gate skips stale commits and commits with a prior successful Azure deployment. The backend uses `apps/server/package-lock.json`, generates Prisma Client at its existing custom output, prunes development dependencies, and deploys only `package.json`, the lockfile, compiled `dist`, and production `node_modules`; the package `npm start` script runs `node dist/index.js`. Azure OIDC authentication, the generated App Service name, and Production slot remain unchanged. The workflow does not run migrations or administrator provisioning.

Configure the App Service with Linux Node.js 26 and startup command `npm start`. Confirm the App Service `PORT` value matches the port the platform routes to; the application defaults to port 5000 if `PORT` is unset. Set these values in App Service configuration, not in GitHub YAML:

- `NODE_ENV=production`
- `PORT` (the App Service's expected listening port)
- `JWT_SECRET` (at least 32 characters)
- `DATABASE_URL` (Supabase pooled runtime connection)
- `DIRECT_URL` (Supabase direct connection; required by Prisma CLI configuration)
- `CORS_ORIGINS` (exact HTTPS Vercel origin(s), comma-separated, no paths or trailing slash)
- `GEMINI_API_KEY` (optional; the app has local fallback behavior when absent)

Enable WebSockets and Always On in App Service. Keep the app at one instance and disable autoscale: the match hub and simulator are process-local, so multiple workers/instances do not provide shared realtime fanout. Set Vercel's `VITE_API_URL` to the Azure HTTPS origin after verifying the hostname. Keep the generated Azure federated identity's GitHub subject restricted to this repository's `main` branch; no publish profile or credential values belong in the workflow.

The existing EC2/PM2 workflow and instructions below remain unchanged until Azure deployment and production health checks are verified. If an EC2 self-hosted runner is still enabled, it may also deploy after the same successful CI push; verify that before pushing this Azure workflow to `main` to avoid two backend deployment paths running for one commit.

### One-time EC2 runner setup (after approval)

First run these read-only checks as `ec2-user`. Do not run `pm2 env` or paste environment output into logs/issues:

```sh
uname -m
cat /etc/os-release
node --version
npm --version
pm2 --version
git -C /home/ec2-user/krikbuzz-live status --short --branch
git -C /home/ec2-user/krikbuzz-live rev-parse HEAD
pm2 describe krikbuzz-api
```

Confirm the checkout is clean and the current deployed checkout is the expected release (`819a38c` per the supplied deployment record), the PM2 cwd is `/home/ec2-user/krikbuzz-live/apps/server`, the process is a single fork-mode process, PM2 uses the expected Node 22.24.0 runtime, and `kill_timeout` is at least 10 seconds. The Node and PM2 information must also be available to a noninteractive runner service. Do not proceed if any check disagrees; do not reveal environment values.

After approval, create a repository-scoped runner in a dedicated directory, not inside the deployment checkout. The following uses the currently published GitHub runner v2.339.1 and its published SHA-256 values; verify the current official release and checksums again when installing:

```sh
RUNNER_VERSION=2.339.1
case "$(uname -m)" in
  x86_64)
    RUNNER_ARCH=x64
    RUNNER_SHA=54f810059f43463d2caf9d57fec2fc04fab8f57fd207c6d77be57ff7f07ba11f
    ;;
  aarch64|arm64)
    RUNNER_ARCH=arm64
    RUNNER_SHA=e281e58381a03c67a5f4387b0323ac57c879e24872a46e14570b1ef0690f49d0
    ;;
  *) echo "Unsupported runner architecture"; exit 1 ;;
esac
RUNNER_ARCHIVE="actions-runner-linux-${RUNNER_ARCH}-${RUNNER_VERSION}.tar.gz"
mkdir -p "$HOME/actions-runner"
cd "$HOME/actions-runner"
test ! -e ./config.sh || { echo "Runner already configured; refusing to overwrite it"; exit 1; }
curl -fL "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/${RUNNER_ARCHIVE}" -o "$RUNNER_ARCHIVE"
printf '%s  %s\n' "$RUNNER_SHA" "$RUNNER_ARCHIVE" | sha256sum --check -
tar -xzf "$RUNNER_ARCHIVE"
```

Check the actual EC2 Linux distribution against GitHub's runner prerequisites before installing any OS packages. Then, in GitHub **Settings > Actions > Runners > New self-hosted runner**, select Linux, copy a fresh short-lived registration token, and run from `$HOME/actions-runner` (paste the token only at the hidden prompt):

```sh
read -r -s -p "GitHub runner registration token: " RUNNER_TOKEN
printf '\n'
./config.sh --url https://github.com/anshulsen/krikbuzz-live --token "$RUNNER_TOKEN" --name krikbuzz-ec2-prod --labels krikbuzz-production --work _work --unattended
unset RUNNER_TOKEN
sudo ./svc.sh install ec2-user
sudo ./svc.sh start
sudo ./svc.sh status
```

The runner connects outbound to GitHub; no inbound port or AWS access key is needed. Run it persistently as `ec2-user` so it can access the existing checkout and PM2 daemon. This gives main-branch deployment code the `ec2-user` account's production filesystem/PM2 privileges. GitHub recommends avoiding self-hosted runners on public repositories: this repository is public, so this design is higher risk even though PR workflows remain on GitHub-hosted runners. A malicious change merged to `main` can execute with the runner user's production access. Protect `main` before registering the runner, keep the deployment workflow limited to successful main pushes, and do not allow PR workflows onto this runner.

### Required GitHub settings

1. Before registering the production runner, protect `main`: require pull requests and the `Git whitespace check`, `Backend tests and build`, and `Frontend tests and production build` checks; block force pushes/deletion. Require an independent review if another reviewer is available. Do not allow unreviewed direct pushes.
2. Add a repository-level self-hosted runner with label `krikbuzz-production`. Restrict runner-group access to this repository and, if GitHub exposes workflow-level runner access, only `.github/workflows/deploy-backend.yml`. CI and PR jobs must not target the self-hosted runner.
3. Create the `production` environment, restrict deployments to `main`, and set environment variable `BACKEND_HEALTH_URL` to the backend origin (for example, the verified loopback URL and port if it is reachable locally), without a trailing slash. This is a URL, not a secret. Do not add GitHub secrets for the current public repository/fetch arrangement. Do not require an environment reviewer if deployments must remain fully automatic.
4. Verify Vercel Git integration separately; keep Vercel as the only frontend deployment method.

The deployment uses `npm ci --prefix apps/server`, which reads the backend's own lockfile; the root lockfile covers only the web workspace. `npm run build:server` runs Prisma generation and the TypeScript build. A dummy local `DIRECT_URL`/`DATABASE_URL` is scoped to CI/build steps only; the existing PM2 runtime environment is not replaced (`pm2 restart` is run without `--update-env`). No migration or administrator command is part of deployment.

For failed runs, inspect the specific job and step in **Actions**. The workflow summary reports the target/deployed commit SHA. Existing logs remain under the PM2 user's log directory; do not use `pm2 flush`. If automatic rollback fails its health checks, stop further pushes, inspect sanitized PM2/workflow errors, and restore the previously recorded commit using the approved EC2 procedure.

### GitHub setup still required

The public GitHub API currently reports the `main` branch as unprotected, with no required status checks. Before registering the production runner, configure a `main` branch ruleset requiring pull requests and the `Git whitespace check`, `Backend tests and build`, and `Frontend tests and production build` checks; block force pushes and deletion. Configure the `production` environment to allow only `main`, and add the non-secret `BACKEND_HEALTH_URL` variable. Do not require a reviewer there if deployment must be automatic. Verify Vercel Git settings as above. No GitHub Actions secrets are required for the current public-repository fetch and runner setup.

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
