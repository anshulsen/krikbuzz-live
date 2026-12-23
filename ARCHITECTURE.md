# Krikbuzz Live architecture

## Runtime shape

```text
React + Vite browser
  ├─ HTTPS REST ───────────────┐
  └─ WSS /ws?matchId&since ────┤
                               v
                       Express 5 API (Node 26)
                       ├─ JWT auth and Zod validation
                       ├─ Prisma 6.19.3 custom client
                       ├─ process-local match hub
                       ├─ one owned demo simulator
                       └─ bounded async commentary worker
                               |
                               v
                  Supabase PostgreSQL
                  (pooled DATABASE_URL at runtime;
                   DIRECT_URL for Prisma CLI)
```

The browser reads match and discovery data over REST. Match WebSockets carry persisted ball events plus separate auxiliary events for chat, prediction leaderboard updates and AI commentary. Ball sequence numbers are match-scoped; clients reconnect with their last accepted sequence. The hub buffers live balls during ordered database replay and suppresses already delivered sequences.

## Write and event flow

1. The simulator or an authorized delivery caller submits a validated delivery.
2. A database transaction locks/allocates the match sequence, stores the ball, rebuilds innings and match state, and settles predictions when the scoring rules say the over or innings has ended.
3. After commit, the server publishes the ball and settlement event.
4. The commentary worker is signalled independently. It claims durable jobs with bounded concurrency and creates commentary from persisted ball facts; provider work does not block the ball transaction or broadcast.
5. Approved chat is stored before its match-scoped event is published. A database lock serializes each user’s rolling rate check.

Ask the Match loads facts from persisted match state. The model returns fact IDs; the backend validates them and constructs the response from those stored values.

## Data and migrations

Prisma schema and additive SQL migrations are under `apps/server/prisma`. `DATABASE_URL` is the pooled runtime URL; `DIRECT_URL` is used by Prisma CLI. Seven migrations, including nullable `Team.kind`, were previously verified applied to the dedicated Supabase database. Review and deploy migrations with `prisma migrate deploy`; do not use `db push` or reset on the shared project.

## Operational limits

- The match hub and auxiliary fanout are process-local. Operate one backend instance; multi-instance delivery requires shared pub/sub.
- The simulator uses a database lease to prevent two instances from owning the demo, but the product still depends on one healthy process for realtime fanout.
- The current match read model has aggregate score data and participant IDs, but lacks named batting/bowling scorecard rows.
- The database has not been verified from a Linux production-like runtime in this workspace. Windows Express initialization previously failed at Prisma TLS setup.
- Gemini provider success is unverified; tests cover provider failure/fallback and fact validation.

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for Linux backend and Vercel setup, protected environment variables, health checks and smoke tests.
