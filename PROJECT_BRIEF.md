# Krikbuzz Live — Competition Project Brief

## Competition context

- Competition: AccioJob AI Open, Round 2.
- Track: Full Stack Developer — Build.
- Project: **Krikbuzz Live: a live cricket match centre with AI**.
- Mode: Solo, no teams.
- Round window: 21 December 2026, 12:00 AM to 27 December 2026, 11:59 PM IST.
- Submission deadline: 27 December 2026, 11:59 PM IST.
- Live link must remain available until 31 January 2027.
- Evaluation: 50% project/live link and 50% 20-minute AI walkthrough.
- The developer's stretch target is a complete mandatory MVP by 23 December, leaving 24–27 December for hardening and polish.

## Product vision

Build a mobile-first, always-live cricket match centre that fans would keep open throughout a match. It combines:
- Live scoreboard and ball-by-ball feed.
- Realtime match updates.
- Fan predictions and leaderboard.
- Realtime fan chat.
- AI commentary.
- “Ask the match” grounded in stored match data.

The application must include an always-live demo match with ID `demo`.

## Expected architecture

- Mobile-first web client.
- API for auth, matches, predictions, chat and Ask the Match.
- WebSocket hub that broadcasts every ball to connected fans.
- Ball simulator built by the project.
- Persistent storage for users, balls, predictions and chat.
- LLM for commentary, Q&A and moderation.
- Optional Redis Pub/Sub for multi-instance WebSocket scaling.

## Required HTTP and WebSocket contract

Keep all endpoint names, methods, payload fields and response shapes exactly as specified.

### Health
`GET /api/health`

Response:
```json
{ "status": "ok" }
```

### Authentication
`POST /api/auth/signup`

Request:
```json
{ "email": "fan@example.com", "password": "password", "name": "Fan Name" }
```

`POST /api/auth/login`

Request:
```json
{ "email": "fan@example.com", "password": "password" }
```

Both return:
```json
{ "token": "...", "user": { } }
```

Use Bearer token authentication. Roles `fan` and `admin` must be enforced on the server.

### Matches
`GET /api/matches`

`GET /api/matches/:id/balls?since=<seq>`

Response:
```json
{ "balls": [] }
```

Return every ball with sequence greater than `since`, in ascending order.

### WebSocket
Connect to:

`/ws?matchId=<id>&since=<seq>`

Every ball event is a JSON message with:
```json
{
  "type": "ball",
  "seq": 1
}
```

The actual event should include the ball data required by the client while preserving `type: "ball"` and an increasing integer `seq`.

Requirements:
- Broadcast each ball to every connected fan of that match within one second.
- On reconnect, deliver all missed balls after the supplied sequence, in order, before continuing live delivery.
- Avoid a replay/live race that can drop or duplicate events.

### Predictions
`POST /api/matches/:id/predictions`

Request:
```json
{ "innings": 1, "over": 0, "bucket": "0-5" }
```

Allowed buckets: `0-5`, `6-10`, `11+`.

Rules:
- One prediction per fan per match/innings/over.
- Prediction locks when the over starts.
- Score after the over: exact bucket = 10 points; adjacent bucket = 3 points; otherwise 0.
- `GET /api/matches/:id/leaderboard` returns the leaderboard.

### Chat
`POST /api/matches/:id/chat`

Request:
```json
{ "text": "Come on India!" }
```

Requirements:
- Realtime chat per match.
- Rate limit: 5 messages per 10 seconds per user.
- AI moderation blocks abuse with HTTP 422.
- Persist accepted messages and broadcast them to the match room.

### Ask the match
`POST /api/matches/:id/ask`

Request:
```json
{ "question": "Who is the top scorer?" }
```

Response:
```json
{ "answer": "..." }
```

The answer must be grounded in stored match data. Never invent a number. Refuse questions the stored data cannot answer.

### Simulation
`POST /api/matches/:id/simulate`

Admin only.

## Mandatory requirements and acceptance criteria

### M1 — Authentication and roles (10 points)
- Signup and login work.
- Passwords are securely hashed.
- JWT Bearer authentication works.
- Fan/admin roles are enforced server-side.
- Admin-only actions cannot be invoked by fans.

### M2 — Live feed and data model (12 points)
- Every delivery is stored.
- Every ball has a sequence number.
- Scoreboard runs, wickets, overs (legal balls only) and run rate are correct to the ball.
- Model extras, wides, no-balls, legal deliveries and wickets correctly.

### M3 — Realtime (20 points)
- WebSocket broadcasts every ball to every connected fan of the match within one second.
- 50-client live-link test should pass.
- Reconnecting clients provide their last sequence and receive every missed ball in order before live events.
- Replay/live transition must not lose events.

### M4 — Predictions and leaderboard (15 points)
- Fans predict the runs bucket for the next over before it starts.
- Predictions lock at over start.
- One prediction per fan per over.
- Score exact bucket 10, adjacent bucket 3.
- Leaderboard updates from persisted scores.

### M5 — Fan chat (10 points)
- Realtime per-match chat.
- Five messages per ten seconds per user.
- AI moderation rejects abuse with HTTP 422.
- Persist and broadcast accepted messages.

### M6 — AI features (18 points)
- One line of AI commentary for every ball.
- Commentary is generated from ball data only.
- Commentary generation never blocks the live feed.
- Ask the Match answers questions from stored data.
- It must not invent stats and must refuse unsupported questions.

### M7 — Product quality (15 points)
- Responsive mobile UI.
- Loading, empty and error states.
- Keyboard and screen-reader basics.
- High-quality visual design and purposeful animations are important to the product evaluation.

## Good-to-have requirements

### G1 — Multi-instance WebSocket scaling
Scale WebSocket hub across two instances using Redis Pub/Sub.

### G2 — AI innings summary
When an innings ends, generate an AI summary with three highlights.

## Bonus (up to +30 points)

- Push notifications for wickets.
- PWA that works offline for the scorecard.
- Voice “Ask the match”.

Implement these only after mandatory requirements are stable.

## Evaluation points

| Area | Points |
|---|---:|
| Auth and roles | 10 |
| Live feed and data model | 12 |
| Realtime | 20 |
| Predictions and leaderboard | 15 |
| Fan chat | 10 |
| AI features | 18 |
| Engineering (contract tests, unit tests, docs, commits, UX) | 15 |
| Bonus | +30 |

## Engineering notes and design constraints

### Sequencing and replay
- Persist a ball before publishing it.
- Use a database-safe sequence allocation strategy scoped to match.
- Query replay using `seq > since ORDER BY seq ASC`.
- Coordinate replay subscription and live events to avoid gaps. A reliable approach is to establish the live subscription/buffer, capture a high-water mark, replay through that mark, then flush buffered events above it in order.
- Ensure duplicate delivery is handled safely by the client using sequence numbers.

### Score calculation
- Legal balls only count toward overs.
- Wides and no-balls do not count as legal balls.
- Store enough delivery detail to calculate batting runs, extras, wickets and legal-ball count without ambiguity.
- Run rate = runs scored divided by overs (legal balls / 6), with correct handling before a legal ball has been bowled.

### AI safety and grounding
- Do not make the LLM the source of truth for score or statistics.
- Calculate facts in application/database code.
- Supply verified facts to the model for natural-language phrasing.
- Commentary input must be limited to the ball event data.
- AI provider latency or failure must not delay ball persistence or fan-out.
- Unsupported questions must receive a clear “data unavailable” response.

### Deployment and submission checklist
- Public GitHub repository created after 21 December 2026, 12:00 AM IST.
- README.md includes setup, `.env.example`, test logins, feature status and AI usage log.
- ARCHITECTURE.md includes diagram, data model and trade-offs.
- Git commits distributed across the five-day competition window.
- No secrets in repository or Git history.
- Live link works in an incognito window.
- Required endpoints and tool names remain exact.
- Live application stays up until 31 January 2027.
- Three-line project description must be submitted (maximum 600 characters).
- Be ready for a 20-minute code walkthrough.

## Current project implementation status

### Completed
- Public repository created: `krikbuzz-live`.
- React + TypeScript + Vite 7.3.8 frontend scaffolded and locally confirmed working.
- Express 5 + TypeScript backend initialized.
- Backend packages installed: Express, CORS, Helmet, dotenv, Zod, `ws`, TypeScript, `tsx` and type packages.
- Minimal Express server created.
- `GET /api/health` returns exactly `{ "status": "ok" }`.
- Prisma CLI and Prisma Client 6.19.3 installed.
- Supabase project created specifically for Krikbuzz Live (separate from the developer's other project).
- Supabase database is healthy; region shown as Singapore (`ap-southeast-1`).
- Prisma schema validation succeeded.
- `.env` is configured locally with pooled and direct Supabase connection URLs; never expose credentials.

### Not completed
- Actual database connectivity test / first migration.
- Full schema.
- Prisma Client singleton.
- Auth and roles.
- Match engine and simulator.
- Ball persistence and scoreboard.
- WebSocket broadcast and replay.
- Predictions and leaderboard.
- Chat, rate limiting and AI moderation.
- AI commentary and Ask the Match.
- Finished UI/animation system.
- Deployment, tests and documentation.

## Current stack

- Frontend: React + TypeScript + Vite 7.
- Styling/UI: Tailwind CSS, shadcn/ui and the user's UI reference ecosystem (configuration pending).
- Backend: Node.js + Express 5 + TypeScript.
- Database: Supabase PostgreSQL.
- ORM: Prisma 6.19.3.
- Realtime: `ws`.
- Validation: Zod.
- Auth planned: JWT + bcrypt.
- AI planned: Gemini API.
- Hosting planned: Vercel + Railway/Render.

## Immediate next steps

1. Verify the active terminal is using Node 26 via fnm.
2. Verify `.env` is ignored by Git and `.gitignore` covers all env files.
3. Test database connectivity safely.
4. Complete Prisma schema for users, matches, innings, balls, predictions, prediction results, chat messages and commentary.
5. Run and verify the first migration.
6. Implement Prisma client singleton and auth endpoints.
