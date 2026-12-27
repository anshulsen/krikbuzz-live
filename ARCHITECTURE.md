# Krikbuzz Live — Architecture

This document describes the implementation currently in the repository. It distinguishes local application behavior from externally configured or production-verified behavior.

## System overview

```mermaid
flowchart TD
    Browser[React and Vite browser app]
    Api[Express 5 API and WebSocket server]
    Hub[Process-local MatchHub]
    Services[Auth, match, cricket, prediction, chat, AI and discovery services]
    Prisma[Prisma 6.19.3 client]
    Postgres[(PostgreSQL on Supabase)]
    Gemini[Google Gemini API]

    Browser -->|HTTPS REST: reads and writes| Api
    Browser <-->|WSS /ws: sequenced live events and replay| Api
    Api --> Services
    Api <-->|WebSocket subscriptions and fanout| Hub
    Services -->|publish committed events| Hub
    Services --> Prisma
    Prisma <-->|queries and transactions| Postgres
    Services -->|optional moderation, commentary, fact selection| Gemini
    Services -->|facts and job state| Prisma
```

The browser uses REST for snapshots, lists, history, discovery, authentication, and user actions. It opens a WebSocket for live match events and reconnect replay. The backend derives score projections from persisted deliveries; Gemini is an optional provider for specific AI tasks, not the source of match scores.

## Repository map

### `apps/web`

- `src/App.tsx` — React Router routes and shared navigation shell.
- `src/pages/` — live scores, match centre, sign-in, and team/player/series directories and detail pages.
- `src/components/` — match and discovery UI, fan-zone panels, and shared feedback states.
- `src/auth/` — browser session and authentication state.
- `src/lib/api.ts` and `api-config.ts` — REST types/client, API-origin validation, and WebSocket URL construction.
- `src/lib/live-scores.ts` and `match-centre.ts` — sequence-aware client data helpers.
- `src/styles/`, `App.css`, and `index.css` — application styling. The frontend package does not list Tailwind CSS.
- `test/` — Node test-runner tests for frontend helpers and configuration.

### `apps/server`

- `src/index.ts` — Express app, middleware, route/service composition, HTTP server, WebSocket installation, demo bootstrap, health endpoints, and shutdown handling.
- `src/config/` — runtime environment validation and CORS origin policy.
- `src/routes/` — authentication, matches, predictions, chat, AI, and discovery HTTP endpoints.
- `src/auth/` and `src/middleware/` — access-token creation/verification and authentication/role checks.
- `src/cricket/` — demo seeding/lifecycle, simulator, delivery validation and persistence, scoring projection, results, and scorecards.
- `src/realtime/` — demo alias resolution, match data reads, in-process event hub, and WebSocket handshake/replay.
- `src/predictions/` — prediction validation/persistence, score buckets, settlement, and leaderboard ranking.
- `src/chat/` — local/Gemini moderation and persisted chat/rate-limit repository.
- `src/ai/` — Gemini client, persisted fact extraction, Ask Match, commentary queue/repository, and worker.
- `src/discovery/` — paginated series/team/player data access.
- `src/scripts/provision-admin.ts` — explicitly invoked admin account provisioning; not part of application startup.
- `prisma/schema.prisma` and `prisma/migrations/` — PostgreSQL data model and migration history.
- `test/` — backend Node test-runner coverage, including in-memory, unit, and repository-oriented tests.

The Prisma client is generated into `apps/server/src/generated/prisma` by the backend build script; generated output is not the source of the schema.

## Data model

The canonical model is `apps/server/prisma/schema.prisma`. The following ER diagram summarizes its relations; column details and enum values remain defined in that schema.

```mermaid
erDiagram
    USER ||--o{ PREDICTION : submits
    USER ||--o{ CHAT_MESSAGE : writes
    COUNTRY o|--o{ TEAM : identifies
    COUNTRY o|--o{ PLAYER : identifies
    COUNTRY o|--o{ SERIES : hosts
    TEAM o|--o{ PLAYER : roster
    TEAM ||--o{ MATCH : team_a
    TEAM ||--o{ MATCH : team_b
    TEAM o|--o{ MATCH : winner
    TEAM o|--o{ MATCH : toss_winner
    TEAM ||--o{ INNINGS : batting_team
    TEAM ||--o{ INNINGS : bowling_team
    SERIES o|--o{ MATCH : groups
    MATCH ||--o{ INNINGS : contains
    MATCH ||--o| SIMULATOR_LEASE : owns
    MATCH ||--o{ PREDICTION : receives
    INNINGS ||--o{ PREDICTION : targets
    MATCH ||--o{ CHAT_MESSAGE : contains
    MATCH ||--o{ AI_COMMENTARY : has
    INNINGS ||--o{ BALL : records
    PLAYER o|--o{ BALL : batter
    PLAYER o|--o{ BALL : non_striker
    PLAYER o|--o{ BALL : bowler
    PLAYER o|--o{ BALL : dismissed_player
    PLAYER o|--o{ BALL : fielder
    BALL ||--o| AI_COMMENTARY : describes
    BALL o|--o| BALL : corrects

    USER {
        string id PK
        string email UK
        string name
        string passwordHash
        enum role
    }
    COUNTRY {
        string id PK
        string name UK
        string code UK
    }
    TEAM {
        string id PK
        string countryId FK
        string name
        string shortName
        enum kind
    }
    PLAYER {
        string id PK
        string teamId FK
        string countryId FK
        string fullName
        string displayName
        enum role
    }
    SERIES {
        string id PK
        string countryId FK
        string name
        string season
    }
    MATCH {
        string id PK
        string teamAId FK
        string teamBId FK
        string seriesId FK
        enum source
        enum format
        enum status
        int nextBallSeq
    }
    INNINGS {
        string id PK
        string matchId FK
        int inningsNumber
        string battingTeamId FK
        string bowlingTeamId FK
        enum status
        int oversLimit
        int targetRuns
    }
    BALL {
        string id PK
        string matchId FK
        string inningsId FK
        int seq
        int overIndex
        int deliveryIndex
        string batterId FK
        string bowlerId FK
        int batterRuns
        int extraRuns
        int totalRuns
        boolean legalDelivery
        string correctionOfId FK
        boolean isVoided
    }
    PREDICTION {
        string id PK
        string userId FK
        string matchId FK
        string inningsId FK
        int overIndex
        enum bucket
        int points
        enum status
    }
    CHAT_MESSAGE {
        string id PK
        string matchId FK
        string userId FK
        string text
        enum moderationStatus
    }
    AI_COMMENTARY {
        string id PK
        string matchId FK
        string ballId FK_UK
        enum status
        enum source
        int attempts
    }
    SIMULATOR_LEASE {
        string matchId PK_FK
        string ownerId
        datetime leaseUntil
    }
```

### Constraints with behavioral significance

- `User.email`, `Country.name`, and `Country.code` are unique.
- `Team` has a composite unique key on `(countryId, name)`; `Series` on `(name, season)`.
- `Innings` is unique by `(matchId, inningsNumber)` and also by `(matchId, id)` so `Ball` can use a composite foreign key to ensure its innings belongs to the same match.
- `Ball` is unique by `(matchId, seq)`; its optional `(sourceProvider, sourceEventId)` pair is also unique per match. `correctionOfId` is unique, allowing at most one direct correction per delivery.
- `Prediction` is unique by `(userId, inningsId, overIndex)`. This database constraint is the final duplicate guard.
- `AiCommentary.ballId` is unique, so a ball has at most one commentary job/record. `SimulatorLease.matchId` is its primary key.
- Team/player/country and match-result references use explicit nullable relations and delete behavior from the schema; do not infer additional cascade rules beyond those declarations.

Principal enums include `UserRole`, `MatchSource`, `MatchFormat`, `MatchStatus`, `InningsStatus`, `ExtraType`, `WicketType`, `PlayerRole`, `PredictionBucket`, `PredictionStatus`, `ChatModerationStatus`, `AiCommentaryStatus`, and `AiContentSource`.

## Core data flows

### Authentication and authorization

`POST /api/auth/signup` validates input, normalizes email, hashes the password with bcrypt, creates a `FAN`, and returns a one-hour HS256 access token plus a safe user object. Public sign-up rejects attempts to set a role. Login checks the stored hash and returns the same token shape. `requireAuth` verifies signature, issuer, audience, expiry, and role claim; `requireRole` gates fan/admin operations. The admin provisioning script separately reads `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `ADMIN_NAME`, hashes the password, and upserts the account as `ADMIN` when deliberately run.

### Match reads and score projection

`PrismaMatchData` lists the current demo and relevant live/upcoming/recent matches, resolves the stable `demo` alias to the active simulated cycle, and supplies snapshots and ball history. Match list and snapshot scores are calculated from persisted balls using the cricket scoring projection; scorecards are calculated from correction-resolved deliveries. The `/api/health` endpoint reports process health; `/api/health/db` performs a database query.

### Ball persistence and scoring

The simulator creates delivery commands and sends them through delivery validation and `persistDelivery`. A database transaction locks the innings and then updates/locks the match row to allocate `nextBallSeq`; the ball is stored before any event is published. The scoring projection is recalculated from the persisted delivery history, including extras, wickets, correction chains, voided events, innings completion, and match result. Prediction settlement is performed in the transaction when an over/innings ends. After commit, the ball and any leaderboard settlement event are sent to the in-process hub. Commentary work is enqueued separately and does not block scoring or broadcast.

### WebSocket events, sequence, and replay

The HTTP server accepts WebSocket upgrades at `/ws?matchId=<id>&since=<seq>`, validates the ID/cursor and production origin, and subscribes the client through `MatchHub`.

- Ball events carry the persisted match ID and increasing sequence number.
- On subscribe, the hub buffers new ball events, captures a replay high-water mark, reads history in ordered pages, then drains buffered events with duplicate suppression before entering live mode.
- The stable `demo` room spans demo-cycle IDs. A fresh `since=0` viewer starts at the current cycle; a reconnect cursor can replay available prior-cycle history.
- The browser stores its last sequence, ignores duplicates, requests missing ball history on a detected gap, and reconnects with exponential backoff. It displays connecting/connected/reconnecting/offline state.
- Chat, leaderboard, and commentary are auxiliary events. They are not ball-sequenced replay records; chat and commentary have separate REST history endpoints.
- Slow clients and invalid/recovery-failed cursors are closed rather than allowing unbounded in-memory queues.

### Predictions and leaderboard

The public prediction over is 1-based; the API converts it to the zero-based `overIndex` stored in PostgreSQL. The repository locks the target innings and match, checks the current next eligible opportunity and that the over has not started, then inserts the prediction. A unique database constraint rejects duplicates even if requests race. Over settlement derives actual runs from persisted deliveries and conditionally transitions pending predictions to settled, making repeat settlement safe. Predictions for overs never bowled after an early innings end settle to zero. The leaderboard aggregates points by user and is exposed without authentication.

### Chat and moderation

Sending chat requires an authenticated `FAN` and valid text. The repository reserves a rate-limit slot per user and match in a transaction before moderation, using a database user-row lock and the rolling ten-second message count. The moderator uses local rules and, when configured, Gemini; provider errors fall back to local moderation. Only approved messages are retained as approved text and published after commit. Chat history is paginated from approved records.

### Commentary and Ask Match

The commentary worker reconciles persisted balls into durable `AiCommentary` jobs, claims jobs with database row locks/leases, and publishes one line per ball. It attempts Gemini generation with a short grace period, then publishes a local line based on persisted batter/bowler/outcome facts. Gemini lines are checked for length/control characters and unsupported numbers; published records carry `GEMINI` or `LOCAL_FALLBACK` source. Corrections can supersede stale commentary.

Ask Match builds facts from persisted match/innings/scorecard data. Common score and top-performer questions are answered in code. Other questions ask Gemini to return exact fact IDs, not free-form factual text; the backend validates IDs and builds the response from stored fact displays. Unsupported questions return the documented safe response when classified as unsupported. If Gemini is unavailable, non-common questions can return 503; the key is optional for server startup, not for every Ask Match path.

## Technical decisions and trade-offs

- **PostgreSQL and Prisma:** relational match/user records, explicit foreign keys and unique constraints, transaction support, and schema migrations provide consistency. `DATABASE_URL` is used by the runtime client; `DIRECT_URL` is used by Prisma CLI configuration.
- **REST and WebSockets:** REST handles request/response reads and writes; WebSockets carry low-latency events. Persisted database history is authoritative for score and ball replay.
- **Sequence and replay:** each match stores the next sequence; demo cycle creation carries sequence progression through the demo lineage. The hub subscribes before replay, buffers concurrent events, and drops duplicates to avoid replay/live races.
- **Prediction consistency:** transaction locks validate the eligible over while unique constraints prevent duplicates; settlement changes only pending rows.
- **Authentication:** signed short-lived bearer tokens carry user ID and role. Public registration can only create fans; admin creation is a separate operator command.
- **Single-process realtime:** `MatchHub` and socket fanout are process-local. A database simulator lease helps prevent multiple simulator owners, but it does not share WebSocket events between application instances. Keep one backend instance unless shared pub/sub and coordinated simulator ownership are introduced and tested.
- **Potential future improvement, not current infrastructure:** shared pub/sub, horizontally scaled socket nodes, and load-tested large-client fanout are not present in this repository.

## Deployment architecture and operations

### Intended/current service configuration

- **Frontend:** Vercel, using root `vercel.json` to install/build the `web` workspace, publish `apps/web/dist`, and rewrite SPA paths to `index.html`. `VITE_API_URL` is a frontend build-time origin; the frontend derives `wss:` from HTTPS for WebSocket connections.
- **Backend:** Azure App Service workflow targets `krikbuzz-live-c7e3f771` via GitHub Actions OIDC. Its `workflow_run` path follows successful `CI` on a push to `main`; a backend package/test/build job uses the tested commit. The workflow does not run migrations or admin provisioning.
- **Database:** Supabase PostgreSQL. Runtime connection uses `DATABASE_URL`; Prisma CLI uses `DIRECT_URL`.
- **Runtime settings:** backend secrets and variables belong in Azure App Service configuration, never in the repository. Configure `JWT_SECRET`, database URLs, `NODE_ENV=production`, and exact `CORS_ORIGINS`; `GEMINI_API_KEY` is optional. Enable App Service WebSockets and Always On, and keep one instance for the process-local hub/simulator architecture.
- **CORS:** the production API and WebSocket upgrade allow configured exact origins. Add the Vercel production origin (and only approved preview origins) to `CORS_ORIGINS`.
- **Migrations:** schema changes are applied through the checked-in Prisma migration process, not automatically at app startup or in the normal Azure deployment workflow.

### Remaining EC2 workflow

`.github/workflows/deploy-backend.yml` is also present and configured to react to successful push-triggered CI on `main`. If a self-hosted runner with labels `self-hosted`, `linux`, and `krikbuzz-production` is online and the protected `production` environment is configured, that workflow can deploy to the existing EC2/PM2 host as well. It may run alongside the Azure workflow. Repository configuration alone cannot confirm whether that runner is currently registered or online; coordinate/disable the EC2 path before treating Azure as the sole production backend.

The repo includes CI/build configuration and deployment workflows, but local documentation/source inspection is not proof of a successful current Azure deployment, healthy production database, or Vercel project settings. Verify those in their respective services after an approved deployment.
