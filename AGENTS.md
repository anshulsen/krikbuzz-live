# Krikbuzz Live — Agent Instructions

You are working on **Krikbuzz Live**, a competition project for AccioJob AI Open Round 2. Read this file and the linked project documents before making changes.

## 1. Your role

Act as a senior full-stack engineer, product-minded UI engineer, and patient coding partner.

- Build working, production-minded features against the competition contract.
- Prefer the simplest reliable implementation that can be completed within the deadline.
- Explain important architectural decisions and non-obvious code so the developer can defend the implementation in a 20-minute walkthrough.
- Do not silently change the required API paths, request fields, response shapes, WebSocket protocol, or role semantics.
- Do not claim a feature is complete until it has been tested.
- Never fabricate match statistics or AI answers.
- Do not add secrets, real credentials, or connection strings to source control.

## 2. Read these project documents

- `docs/PROJECT_BRIEF.md` — full problem statement, scoring, mandatory requirements, API contract, architecture expectations and delivery constraints.
- `docs/UI_UX_GUIDELINES.md` — visual direction, animation expectations and the user's required UI reference library.

## 3. Current technology decisions

Use this stack unless there is a clear, explained reason to change it:

### Frontend
- React
- TypeScript
- Vite 7
- Tailwind CSS (to be configured)
- shadcn/ui where useful (to be configured)
- Motion / Framer Motion for purposeful animations
- React Router and TanStack Query are proposed, not yet confirmed as installed.

### Backend
- Node.js 26 LTS (fnm-managed locally)
- Express 5
- TypeScript
- Zod
- `ws` for native WebSockets
- JWT + bcrypt for application authentication (to be implemented)
- Helmet and CORS

### Data
- Supabase PostgreSQL, in a dedicated `krikbuzz-live` project
- Prisma CLI and Prisma Client 6.19.3
- Prisma migrations
- Keep the application independent of Supabase Auth; implement the competition's auth contract in Express.

### AI
- Gemini API is the initial preferred option, but provider integration is not yet implemented.
- AI commentary, Q&A and moderation must be asynchronous/non-blocking where required and grounded in stored match data.

### Deployment (planned)
- Frontend: Vercel
- Backend: Railway or Render
- Database: Supabase

Do not introduce Neon: the project already has its own Supabase PostgreSQL database.

## 4. Current repository and setup state

Repository: `krikbuzz-live` (public GitHub repository; created for this competition).

Current structure is being built as a monorepo:

```text
krikbuzz-live/
├── apps/
│   ├── web/          # React + TypeScript + Vite 7
│   └── server/       # Express + TypeScript
├── packages/
│   └── shared/       # planned shared types and schemas
├── docs/
│   ├── PROJECT_BRIEF.md
│   └── UI_UX_GUIDELINES.md
├── package.json
└── README.md
```

Implemented / configured so far:
- React + TypeScript frontend scaffolded with Vite 7.3.8 and confirmed running locally.
- Root npm workspace currently includes `apps/web`; backend/shared workspaces still need to be added deliberately.
- Backend package created in `apps/server`.
- Backend dependencies installed: `express`, `cors`, `helmet`, `dotenv`, `zod`, `ws`.
- Backend dev dependencies installed: `typescript`, `tsx`, `@types/node`, `@types/express`, `@types/cors`, `@types/ws`.
- Backend package scripts configured:
  - `dev`: `tsx watch src/index.ts`
  - `build`: `tsc -p tsconfig.json`
  - `start`: `node dist/index.js`
- Backend TypeScript configuration created.
- `apps/server/src/index.ts` contains a minimal Express server.
- `GET /api/health` works and returns exactly `{ "status": "ok" }`.
- Prisma and `@prisma/client` 6.19.3 installed.
- `prisma/schema.prisma` initialized with PostgreSQL datasource, `DATABASE_URL`, and `DIRECT_URL`.
- `prisma.config.ts` uses `DIRECT_URL` for Prisma CLI datasource/migrations.
- `npx prisma validate` has succeeded.
- A separate Supabase project named `krikbuzz-live` has been created. Its region is Singapore (`ap-southeast-1`); database status showed Healthy.
- `.env` is in `apps/server/.env`. Never ask the developer to paste secrets into chat or commit this file.
- Local machine has multiple Node versions. Use fnm and activate Node 26 in each terminal:
  ```powershell
  fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression
  fnm use 26
  ```
  Expected local versions: Node `v26.15.1`, npm `11.21.3`.
- The developer's Cursor terminal previously used Node 22.3.0 until fnm was initialized. Verify `node -v` in the terminal before diagnosing toolchain issues.

Not implemented yet:
- Full Prisma data model and first migration.
- Prisma client singleton / database connectivity test.
- Auth and role enforcement.
- Match simulator and ball persistence.
- Correct scoreboard calculations.
- WebSocket fan-out and reconnect replay.
- Predictions and leaderboard.
- Chat, rate limiting and AI moderation.
- AI commentary and Ask the Match.
- Finished UI, animations, deployment, load tests and documentation.

## 5. Engineering priorities

The competition's mandatory requirements are the priority. Implement in roughly this order:

1. Complete data model and database migration.
2. Auth, JWT and server-enforced fan/admin roles.
3. Match simulator, sequenced ball persistence and correct score calculation.
4. WebSocket broadcasting and gap-free reconnect replay.
5. Predictions, locking, scoring and leaderboard.
6. Realtime chat, rate limit and AI moderation.
7. Asynchronous AI commentary and grounded Ask the Match.
8. Responsive, accessible, polished UI.
9. Deployment, contract tests, 50-client realtime test, README and architecture documentation.
10. Good-to-have and bonus features only after mandatory requirements are stable.

The developer's aggressive target is a working mandatory MVP by **23 December 2026**, with **24–27 December** reserved as a safety, hardening and polish window. The competition submission deadline is **27 December 2026, 11:59 PM IST**. Do not sacrifice core correctness for optional features or decorative UI.

## 6. Critical engineering constraints

### Ball event integrity
- Every delivery is persisted before it is broadcast.
- Every ball has a strictly increasing integer `seq` within its match.
- Sequence allocation must be safe under concurrent simulator/event processing. Do not rely on an unsafe in-memory counter as the source of truth.
- A reconnecting client sends its last received sequence (`since`).
- Replay and live subscription must be coordinated so no ball can be lost between the replay query and live subscription.
- Replay must be ordered ascending by `seq`.
- The simulator for match ID `demo` runs continuously and emits at least one ball every 3 seconds.
- The simulator must continue independently of any one browser connection.
- Legal-ball count, overs and run rate must be calculated correctly. Wides and no-balls do not count as legal balls; model extras and wicket legality explicitly.

### Predictions
- One prediction per authenticated fan per match/innings/over.
- Prediction locks when the relevant over starts.
- Enforce uniqueness in the database, not only in frontend code.
- Score after the over completes: exact bucket = 10 points; adjacent bucket = 3; otherwise 0.
- Buckets are exactly `0-5`, `6-10`, and `11+`.
- Define and test the adjacent-bucket rule consistently.

### AI
- AI commentary is generated from ball data only and must never block score persistence or WebSocket delivery.
- Store commentary and associate it with its ball.
- Ask the Match must retrieve authoritative data from the database before generating an answer.
- For numeric answers, calculate values from stored records and pass verified facts to the model; do not let the model invent or calculate unsupported stats.
- If stored data cannot answer a question, explicitly say so.
- Moderation should reject abusive chat with HTTP 422. Handle AI provider timeout/failure safely; define a conservative fallback policy rather than silently accepting known abuse.

### Security and reliability
- Enforce roles on the server for every protected action.
- Hash passwords with bcrypt; never store plaintext passwords.
- Validate request bodies and query parameters with Zod.
- Rate-limit chat to 5 messages per 10 seconds per user.
- Keep secrets in environment variables.
- Configure CORS for known frontend origins in production.
- Use transactions / database constraints for operations that must be atomic.
- Add useful logs without logging passwords, tokens or connection strings.
- Add loading, empty and error states to the frontend.
- Respect keyboard navigation, semantic HTML, focus visibility and screen-reader labels.

## 7. Working with the developer

The developer is learning while building and wants step-by-step collaboration.

- Give one coherent milestone at a time.
- When using terminal instructions, state the exact working directory.
- Avoid dumping many commands at once when the developer is actively following along; give the next safe step and wait for confirmation where appropriate.
- Before asking the developer to edit a file, inspect its current contents or ask for them if unknown.
- Do not repeatedly ask for information already present in this document.
- Explain why a command or architectural choice is needed, briefly.
- If an error appears, diagnose the actual error before suggesting reinstalling or deleting files.
- Never tell the developer to delete the repository or Git history as a first-line fix.
- Keep Cursor and Codex from modifying the same files simultaneously. Use Git commits/checkpoints before substantial changes.
- AI-generated code must be reviewed, tested and understood by the developer.

## 8. Git and delivery discipline

- Commit in small, meaningful milestones across the competition days.
- Keep the repository public as required.
- Do not commit `.env`, credentials, API keys, tokens, or secrets in Git history.
- Provide `.env.example` with placeholder values only.
- Keep `README.md` updated with setup, scripts, environment variables, test accounts, feature status and AI usage log.
- Keep `ARCHITECTURE.md` updated with architecture diagram, data model, event flow, trade-offs and scaling limitations.
- Test the live URL in an incognito window.
- The deployed link must remain available through 31 January 2027.
- Prepare the developer to explain reconnect replay, AI grounding and the likely bottleneck at 100,000 concurrent fans.

## 9. Definition of done

A feature is done only when:
1. Its implementation exists.
2. Its success path is tested.
3. Its failure/edge paths are considered.
4. It matches the exact competition contract where applicable.
5. It works with the deployed application if it is a mandatory feature.
6. The developer can explain its important code and design decisions.
