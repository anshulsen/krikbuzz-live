# Krikbuzz Live API

The Express API is served by `apps/server`. Errors use `{ "error": { "code", "message" } }` unless noted otherwise. Authenticated requests use `Authorization: Bearer <token>`.

## Health

### `GET /api/health`

Returns `{ "status": "ok" }`. Database-dependent UI should use actual resource requests and handle their failures; this endpoint is intentionally independent of database availability.

## Authentication

### `POST /api/auth/signup`

Body: `{ "name": string, "email": string, "password": string }`

Returns `201 { "token": string, "user": SafeUser }`; duplicate email returns 409.

### `POST /api/auth/login`

Body: `{ "email": string, "password": string }`

Returns `200 { "token": string, "user": SafeUser }`; invalid credentials return 401.

## Matches

### `GET /api/matches`

Reads persisted matches and returns:

```json
{
  "matches": [{
    "id": "persisted-match-id",
    "source": "OFFICIAL | SIMULATED | HISTORICAL",
    "format": "T20 | ODI | TEST",
    "status": "SCHEDULED | LIVE | COMPLETED | ABANDONED",
    "teamA": { "id": "team-id", "name": "Team", "shortName": "T" },
    "teamB": { "id": "team-id", "name": "Team", "shortName": "T" },
    "venue": "Venue",
    "scheduledStartAt": null,
    "currentInningsNumber": 1,
    "latestBallSeq": 0,
    "innings": [{
      "inningsNumber": 1,
      "battingTeam": { "id": "team-id", "name": "Team", "shortName": "T" },
      "bowlingTeam": { "id": "team-id", "name": "Team", "shortName": "T" },
      "score": { "totalRuns": 0, "wickets": 0, "overs": "0.0" }
    }],
    "resultType": null,
    "winnerTeam": null,
    "resultSummary": null,
    "result": null
  }]
}
```

The example is illustrative only; clients must display returned persisted data and tolerate additional score projection fields. `source` is authoritative for labelling simulated versus official/historical matches. Results are calculated by the existing cricket result logic from persisted innings deliveries.

The first seeded demo match retains the persisted ID `krikbuzz-demo-t20`. The stable `demo` read/realtime alias resolves to the current live simulated cycle. Completed cycles remain persisted and visible in the match collection under their own IDs; collection responses always return persisted IDs. Demo cycles use unique match IDs and carry the ball sequence forward, so archived ball rows are preserved and reconnect cursors remain increasing across cycles.

### Team information in match summaries

Team summaries now include `kind` (`NATIONAL`, `FRANCHISE`, `DOMESTIC`, or `null`) and `country` (`{ id, name, code }` or `null`). National flags may be shown only when `kind` is `NATIONAL`. Existing team rows remain `null` until classified.

### `GET /api/matches/:id`

Returns the existing detail snapshot `{ "match", "innings", "result" }`.
Each `innings` entry includes its persisted `id` and `inningsNumber`, allowing clients to associate ball-history rows (`inningsId`) with the correct innings.

### `GET /api/matches/:id/balls?since=<seq>`

Returns `{ "balls": [] }`, ordered by increasing sequence and including only persisted deliveries with `seq > since`.

### `POST /api/matches/:id/simulate`

ADMIN bearer authentication required. Requests one immediate delivery through the active demo simulator lifecycle, lease owner, existing scoring, persistence and broadcast path. Returns `202 { "status": "accepted", "matchId": "..." }`; returns 409 when the requested match is not a simulated T20 or this server is not the active lease owner. The normal simulator remains scheduled independently.

## Series, teams and players

Directory endpoints use `page` (default `1`) and `pageSize` (default `20`, maximum `50`). Directory responses contain `items`, `total`, `page`, `pageSize`, and `totalPages`. Search is case-insensitive and bounded to 100 characters. Invalid IDs or query values return 400 with `{ "error": { "code", "message" } }`; missing detail records return 404.

### `GET /api/series?q=<text>&format=T20&page=1&pageSize=20`

Returns `{ "items": [{ id, name, season, startsAt, endsAt, country, formats, matchCount }], total, page, pageSize, totalPages }`. `formats` are distinct formats from persisted matches belonging to the series. `format` filters to series with at least one match in that format.

### `GET /api/series/:id?matchPage=1&matchPageSize=20`

Returns `{ "series": { id, name, season, startsAt, endsAt, country, formats, participatingTeams }, "matches": [...], "pagination": { page, pageSize, total, totalPages } }`. Participating teams and fixtures are derived from persisted linked matches; no standings are calculated.

### `GET /api/teams?q=<text>&countryId=<id>&kind=NATIONAL&page=1&pageSize=20`

Returns `{ "items": [{ id, name, shortName, kind, country }], "countries": [{ id, name }], total, page, pageSize, totalPages }`. A null `kind` means the team has not been classified. Country association alone is not a national-team classification.

### `GET /api/teams/:id`

Returns `{ "team": { id, name, shortName, kind, country, players, matches, series } }`. Matches are the latest 12 persisted fixtures/results associated with either team side. Series participation is derived from those returned matches.

### `GET /api/players?q=<text>&teamId=<id>&countryId=<id>&role=BATTER&page=1&pageSize=20`

Returns `{ "items": [{ id, fullName, displayName, role, team, country }], "countries": [...], "teams": [...], total, page, pageSize, totalPages }`.

### `GET /api/players/:id`

Returns `{ "player": { id, fullName, displayName, role, team, country } }`. The database currently has no batting style, bowling style, biography, photograph, or career-statistics read model; these are omitted rather than fabricated.

## Realtime

Connect to `/ws?matchId=<id>&since=<seq>`. Ball events have `type: "ball"` and increasing integer `seq`. Auxiliary match events currently include `chat_message`, `leaderboard_update`, `ai_commentary`, and `ai_commentary_superseded`. Auxiliary events do not replace or alter ball sequence ordering. On reconnect, provide the last received ball sequence.

## Predictions and leaderboard

### `POST /api/matches/:id/predictions`

FAN bearer auth required. Body: `{ "innings": number, "over": number, "bucket": "0-5" | "6-10" | "11+" }`. `over` is zero-based. Returns `201 { "prediction": ... }`.

### `GET /api/matches/:id/predictions?innings=<number>&over=<zero-based>`

FAN bearer auth required. Returns only the signed-in fan's prediction for that match, innings and over: `200 { "prediction": { id, innings, over, bucket, points, status, submittedAt, settledAt } }` or `200 { "prediction": null }` if none exists. Missing match returns 404; invalid query returns 400.

### `GET /api/matches/:id/leaderboard`

Bearer auth required. Returns `{ "leaderboard": [{ "displayName", "points", "rank" }] }`.

## Chat

### `POST /api/matches/:id/chat`

FAN bearer auth required. Body: `{ "text": string }`. Returns an approved message, 422 for moderation rejection, or 429 when rate-limited.

### `GET /api/matches/:id/chat?limit=<1..100>&cursor=<message-id>`

Returns `{ "messages": [], "nextCursor": string | null }` in chronological order. Default page size is 50.

## AI

### `POST /api/matches/:id/ask`

Bearer auth required. Body: `{ "question": string }`. Returns a verified answer with claim references; unsupported questions return 422 and provider/verification failures return 503.

### `GET /api/matches/:id/commentary?limit=<1..100>&cursor=<commentary-id>`

Returns published, current commentary in `{ "commentaries": [], "nextCursor": string | null }`. Commentary generation is asynchronous relative to ball persistence and broadcast.

## Current read API gaps

The additive `Team.kind` migration has been applied to the dedicated database. Existing rows remain unclassified (`null`) until a trusted source or explicit admin process sets their kind. Match snapshots and ball events do not include player display names, so a complete named batter/bowler scorecard still needs further backend read-model work.
