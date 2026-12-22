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
- M2–M7: not implemented yet.
- Prisma migration for the `User` model: applied. Runtime health check through `DATABASE_URL` still returns an initialization failure and needs follow-up before live signup/login can be verified against Supabase.

## AI usage

AI usage will be documented here as product AI features are added.
