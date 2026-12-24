# Krikbuzz Live

Real-time cricket match centre with AI-powered commentary and fan engagement.

## Backend setup

Run commands from the repository root. Install Node.js 26 and npm, then install server dependencies with `npm install --prefix apps/server`.

Copy `apps/server/.env.example` to `apps/server/.env` and set:

- `PORT`: API port (defaults to 5000).
- `JWT_SECRET`: a private random string of at least 32 characters. Do not commit it.
- `DATABASE_URL`: pooled Supabase PostgreSQL URL for runtime queries.
- `DIRECT_URL`: direct Supabase PostgreSQL URL for Prisma migrations.

Then run:

```powershell
npm run prisma:validate --prefix apps/server
npm run prisma:generate --prefix apps/server
npm run prisma:migrate:deploy --prefix apps/server
npm run build:server
npm run dev:server
```

`GET /api/health` returns `{ "status": "ok" }`. `GET /api/health/db` checks database availability separately.

The cricket entities and source-independent scoring rules are documented in [docs/CRICKET_DOMAIN.md](docs/CRICKET_DOMAIN.md). M6 AI commentary and Ask the Match contracts are documented in [docs/AI_FEATURES.md](docs/AI_FEATURES.md).

## Authentication (M1)

Signup accepts `name`, `email` and `password` at `POST /api/auth/signup`. Login accepts `email` and `password` at `POST /api/auth/login`. Both success responses contain `{ "token", "user" }`; the safe user object contains `id`, `name`, normalized `email`, `role`, `createdAt` and `updatedAt`. Password hashes are never returned.

Passwords are bcrypt hashed with cost 12. Public signup always creates a `FAN`. The JWT is an HS256 token that expires after one hour and carries the user's ID and role. Protected routes use `Authorization: Bearer <token>`, `requireAuth` and `requireRole("ADMIN")` (or another allowed role). Missing/invalid tokens return 401 and insufficient roles return 403.

Signup example:

```json
{
  "name": "Fan Name",
  "email": "fan@example.com",
  "password": "a-long-password"
}
```

## Verification

```powershell
npm run test --prefix apps/server
npm run build:server
npm run prisma:validate --prefix apps/server
```

Authentication tests use an in-memory repository and do not connect to or mutate Supabase.

## Feature status

- M1 authentication and role middleware: implemented.
- M2.1 cricket domain schema and migration foundation: implemented.
- M2.2 deterministic scoring projection and delivery validation: implemented and unit-tested. No-ball plus byes/leg-byes remains unsupported until extras receive a component breakdown field.
- M2.3 T20 simulator and M2.4 demo match lifecycle: implemented and unit-tested.
- M3 realtime match events and reconnect ball replay: implemented and unit-tested.
- M4 predictions, settlement and leaderboard: implemented and unit-tested.
- M5 fan chat, moderation and rate limiting: implemented and unit-tested.
- M6 async AI commentary and fact-validated Ask the Match: implemented and unit-tested.
- M7 moderation tooling: not implemented yet.
- Prisma migration history: seven migrations, including `Team.kind`, verified applied to the dedicated database. Windows Express startup still reports a Prisma TLS initialization failure; standalone query diagnostics succeeded, but full runtime verification remains outstanding. Linux runtime verification has not yet been performed.
- Production API deployments must set `NODE_ENV=production` and an exact comma-separated `CORS_ORIGINS` allowlist; see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## AI usage

M5 uses Gemini for chat moderation with a local fallback. M6 uses Gemini to select backend fact IDs for commentary and Ask the Match; API answers are composed from persisted fact values, not free-form model text.

## Competition submission

- **Live link:** Not deployed or production-verified from this workspace. Add the approved public URL here after deployment verification.
- **Architecture:** React + TypeScript + Vite frontend (`apps/web`); Express 5 + TypeScript API (`apps/server`); Prisma/PostgreSQL persistence; WebSocket replay publishes persisted ball events in match sequence order.
- **Demo assumption:** `demo` is a clearly labelled simulated fixture. Its scores and commentary are not official match data. Ask Match claims are rendered from persisted backend facts; unsupported questions receive the documented safe refusal.
- **Deployment:** The Vercel frontend configuration and separate always-on WebSocket-capable backend requirements are in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- **Local checks:** `npm run test --prefix apps/server`, `npm run build:server`, `npm run test --workspace=web`, and `npm run build` from the repository root. These checks do not prove deployment or live database connectivity.
