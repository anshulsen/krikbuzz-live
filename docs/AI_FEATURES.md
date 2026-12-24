# M6 AI commentary and Ask the Match

## Commentary processing

Ball persistence and ball publication remain the synchronous source of truth. After the committed ball event is published, the simulator only signals the commentary worker in memory; it does not wait for queue work, a provider call, or an AI database write. A periodic database reconciliation also finds persisted balls with no commentary job, including after a restart.

`AiCommentary` is both the durable job and result record. A unique `ballId` prevents duplicate jobs. Workers claim rows with PostgreSQL `FOR UPDATE SKIP LOCKED`, use a 30-second processing lease, and run with bounded concurrency (`AI_COMMENTARY_CONCURRENCY`). Gemini calls use the existing `GEMINI_API_KEY`, `GEMINI_MODERATION_MODEL`, and `AI_MODERATION_TIMEOUT_MS`. A valid Gemini line can publish within a 300 ms grace period; otherwise a local line assembled from canonical persisted facts publishes immediately without provider retries. Gemini requests that outlive the grace period retain their worker slot until they settle, keeping provider concurrency bounded. Temporary local fact/database processing failures are retried after a delay. No prompt or provider error body is stored or logged.

Gemini chooses only among backend-created fact IDs. The server validates every returned ID and constructs the final one-line output from the corresponding canonical fact display values. It never publishes free-form model text.

When a persisted ball has a correction child, commentary for the old ball becomes `SUPERSEDED`, its text is cleared, and an `ai_commentary_superseded` event tells connected clients to remove it. The corrected ball receives its own durable job and commentary. History excludes superseded commentary and rows whose ball has a correction.

## HTTP contracts

- `GET /api/matches/:id/commentary?limit=50&cursor=<id>` returns published, current commentary in chronological order. The page limit is 1–100; older pages use `nextCursor`.
- `POST /api/matches/:id/ask` requires an authenticated account and accepts `{ "question": "..." }` with 1–500 characters.
- A supported Ask response is `{ "supported": true, "answer": "...", "claims": [{ "factId": "innings-1.runs", "value": 42, "text": "India 42/1" }] }`. Common score, top-scorer and top-wicket-taker questions are calculated directly from persisted facts without Gemini.
- The model may return only `{ "unsupported": true, "claims": [] }` or a list of fact IDs. The backend rejects unknown or duplicate references and constructs answer text from stored facts. Unsupported questions return HTTP 200 with `{ "answer": "I can't answer that from the match data." }`; provider failure or invalid provider output returns a safe HTTP 503.

## WebSocket events

Commentary is an auxiliary event and does not participate in ball `seq` ordering:

```json
{"type":"ai_commentary","matchId":"...","commentary":{"id":"...","ballId":"...","ballSeq":12,"text":"...","source":"GEMINI","createdAt":"..."}}
```

Correction invalidation is sent separately:

```json
{"type":"ai_commentary_superseded","matchId":"...","commentaryId":"...","ballId":"...","ballSeq":12}
```

The WebSocket event is live fanout; clients recover missed commentary with the REST history route. Existing ball, chat and leaderboard event contracts are unchanged.

## Limits

The match hub remains process-local. Database job claims prevent duplicate commentary work across workers, but auxiliary WebSocket fanout is not shared between server instances. Ask the Match currently has request-length and provider-timeout bounds but no persistent per-user quota. Commentary is based only on the supported persisted fields and can refuse questions about data not represented in those facts.
