# Krikbuzz Live 🏏

Krikbuzz Live is a mobile-first cricket match centre for following live and simulated matches. It combines scorecards, ball-by-ball updates, match discovery, predictions, a public leaderboard, fan chat, commentary, and match-data Q&A.

## Technology

- **Web:** React 19, TypeScript, Vite, CSS
- **API:** Node.js, Express 5, TypeScript, Zod, WebSockets (`ws`)
- **Data:** PostgreSQL (Supabase) and Prisma 6.19.3
- **AI integration:** Google Gemini API (optional at runtime; see [AI usage](#ai-usage))
- **Hosting configuration:** Vercel frontend and Azure App Service backend

## Local setup

### Prerequisites

- Node.js 26.x (matches the repository CI and Azure deployment workflow)
- npm, included with Node.js; the repository does not pin a separate npm version
- A PostgreSQL database for running the backend and applying migrations

### Install

```sh
git clone https://github.com/anshulsen/krikbuzz-live.git
cd krikbuzz-live
npm ci --include=optional
npm ci --prefix apps/server
```

The root install covers the `apps/web` npm workspace. The backend has its own lockfile and install.

### Configure environment

Copy `apps/server/.env.example` to `apps/server/.env`, then provide the local values described below. Do not commit `.env` files or place production credentials in source control. The backend loads its `.env` with `dotenv/config`.

For local Vite development, `VITE_API_URL` is optional: development defaults to `http://localhost:5000`. Production frontend builds require it. Set it in the Vite environment (for example, `apps/web/.env.local`) to the backend's HTTP(S) origin, without a path or trailing slash.

#### Backend runtime variables

The runtime validator is `apps/server/src/config/env.ts`.

| Variable | Required? | Purpose / default |
|---|---|---|
| `JWT_SECRET` | Yes | HS256 signing key; at least 32 characters. |
| `DATABASE_URL` | Yes | PostgreSQL connection used by the running API. |
| `DIRECT_URL` | Yes | Direct PostgreSQL connection used by Prisma CLI operations. |
| `NODE_ENV` | No | Runtime mode; defaults to `development`. Must be `production` for production behavior. |
| `PORT` | No | HTTP/WebSocket listener port; defaults to `5000`. |
| `CORS_ORIGINS` | Production required | Comma-separated, exact HTTP(S) origins. Must be non-empty in production; origins cannot include paths or trailing slashes. |
| `DEMO_DELIVERY_DELAY_MS` | No | Simulator tick interval; defaults to `2000` ms. The runtime validator accepts 250–60,000 ms and the lifecycle caps delivery cadence at 3 seconds. |
| `GEMINI_API_KEY` | No | Enables Gemini-backed moderation, commentary, and non-common Ask Match questions. Blank is treated as unset. |
| `GEMINI_MODERATION_MODEL` | No | Gemini model name shared by the integration; defaults to `gemini-2.5-flash`. |
| `AI_MODERATION_TIMEOUT_MS` | No | Gemini request timeout; defaults to `3000` ms. |
| `AI_COMMENTARY_CONCURRENCY` | No | Commentary worker concurrency; defaults to `2`. |
| `AI_COMMENTARY_POLL_MS` | No | Commentary queue poll interval; defaults to `1000` ms. |
| `AI_COMMENTARY_MAX_ATTEMPTS` | No | Commentary retry limit; defaults to `3`. |

The validator also bounds the numeric AI settings; see `apps/server/src/config/env.ts` for exact accepted ranges.

#### Frontend variable

| Variable | Required? | Purpose |
|---|---|---|
| `VITE_API_URL` | Production required | Backend HTTP(S) origin used for REST and from which the browser derives the WebSocket URL. In development, it defaults to `http://localhost:5000`. |

#### Admin provisioning variables

These are read only by `npm run provision:admin --prefix apps/server`, not by normal server startup:

- `ADMIN_EMAIL` and `ADMIN_PASSWORD` are required for that command. The password must be 12–72 UTF-8 bytes.
- `ADMIN_NAME` is optional and defaults to `Krikbuzz Admin`.

Use these only in a protected environment when deliberately provisioning or rotating the admin account. Never put them in the frontend environment.

**Template verification note:** `.env.example` is present, but its contents were not readable in this documentation pass. Its completeness and consistency with the runtime variable list above are therefore unverified; compare the template with `env.ts` before relying on it.

#### Diagnostic environment variables

`PRISMA_QUERY_ENGINE_LIBRARY` is inspected for diagnostic logging as a possible Prisma engine override. `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` (including lowercase forms), `NODE_EXTRA_CA_CERTS`, and `SSL_CERT_FILE` are reported as configured/unconfigured diagnostic metadata; this application does not validate or set them.

### Database setup

Create/provision a PostgreSQL database and configure `DATABASE_URL` and `DIRECT_URL`. From the repository root, validate and inspect migration status with:

```sh
npm run prisma:validate --prefix apps/server
npm run prisma:status --prefix apps/server
```

Apply checked-in migrations only when you intend to update the target database:

```sh
npm run prisma:migrate:deploy --prefix apps/server
```

The server does not apply migrations automatically at startup. Do not use `prisma db push` as a substitute for the checked-in migration history.

### Run locally

Start the API and Vite frontend in separate terminals from the repository root:

```sh
npm run dev:server
npm run dev
```

The API defaults to `http://localhost:5000`. The frontend uses that origin automatically in development unless `VITE_API_URL` is set. The `demo` match is a simulated fixture using seeded team/player data; its scores and events are generated and are not official.

### Tests and builds

```sh
npm test --prefix apps/server
npm test --workspace=web
npm run prisma:validate --prefix apps/server
npm run build:server
npm run build
npm run lint
```

`npm run verify:competition` runs the focused backend realtime, predictions, and chat tests. Tests/builds do not establish production database connectivity or successful deployment.

## Test logins

No working test or demo login credentials are provided. Authentication tests create temporary users in an in-memory repository; those test-only records cannot be used to sign in to a running application. Public sign-up creates a `FAN`; an administrator must be provisioned deliberately using the protected command and variables above.

## Feature status

Statuses below reflect source implementation; they are not claims of production verification.

| Feature | Status | Notes |
|---|---|---|
| Authentication and roles | Implemented | Sign-up/login, signed access tokens, and role middleware; public sign-up always creates a fan. |
| Live match centre and score updates | Implemented | Scores are projected from persisted ball records; the browser updates from match events and refreshes details when needed. |
| Ball-by-ball commentary | Implemented | Durable commentary jobs publish Gemini or local fallback lines. |
| WebSocket/reconnection support | Implemented | Sequenced ball replay, buffered handoff to live events, client gap recovery, and reconnect backoff. |
| Predictions and leaderboard | Implemented | Next-over validation, unique prediction constraint, settlement, and public leaderboard endpoint. |
| Live chat and moderation | Implemented | Authenticated fan messages, persisted moderation decisions, rate limiting, and local moderation fallback. |
| AI commentary and Ask Match | Implemented | Commentary has a local fallback. Common score/top-performer questions are answered in code; other Ask Match questions need Gemini and return unavailable when it cannot be used. |
| Match simulation/demo | Implemented | A database-backed simulated T20 demo lifecycle, with a stable `demo` alias across cycles. Its scores are not official. |

## AI usage

The backend calls the Google Gemini REST API for chat moderation, commentary wording, and fact selection for Ask Match. `GEMINI_API_KEY` is optional for server startup: chat falls back to local rules, commentary publishes a locally generated score note, and common Ask Match questions are answered directly. Other Ask Match questions may return 503 when Gemini is unavailable.

Ask Match gives Gemini persisted match facts and accepts only references to known fact IDs; the backend constructs the displayed answer from those stored values. Commentary is limited to supplied batter, bowler, and outcome facts and is checked for unsupported numbers. These checks reduce unsupported output but do not constitute independent production accuracy verification.

### AI usage log

- **Provider/integration:** Google Gemini, called by the backend through `GeminiJsonClient` using the `generateContent` REST endpoint.
- **Uses:** classify chat messages, propose concise commentary, and select supported fact references for non-common match questions.
- **Application use:** When configured, chat text, Ask Match questions with supplied facts, and ball batter/bowler/outcome data are sent to Gemini for the relevant moderation or generation task. Gemini does not calculate or persist the score. Ball scoring comes from persisted delivery records. Ask Match responses are rendered from verified backend facts, not free-form model prose; commentary is stored with its source (`GEMINI` or `LOCAL_FALLBACK`).
- **Limitations:** availability, rate limits, and response validity depend on the provider. Local fallbacks do not provide Gemini-level moderation coverage, and unsupported questions without Gemini can be reported as temporarily unavailable.
