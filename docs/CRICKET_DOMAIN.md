# Cricket domain model and scoring rules

## Model overview

- **Country** stores a canonical country name and unique short code. It can own teams, players and series.
- **Team** optionally belongs to a country. Its distinct `teamA` and `teamB` match relations prevent the two match slots from being conflated. Team names are unique within a country when a country is present.
- **Player** can have a current team and country. Ball participant links are nullable so imported data can be retained when a source omits player identity.
- **Series** groups matches by name and optional season, with an optional organizing country and date range.
- **Match** records source, format, status, the two teams, venue, scheduled and actual times, toss, result, winner, current innings number, and the next sequence value. A scheduled match can have no innings yet.
- **Innings** belongs to one match and identifies the batting and bowling teams, innings number, status, optional over limit and target. Runs and wickets are not stored as authoritative totals; they are rebuilt from its deliveries.
- **Ball** belongs to an innings and stores its match ID, match-wide sequence, zero-based over index, one-based delivery-attempt index, participants, run breakdown, extra category, wicket, legality, event/recording times and optional source metadata.

The ball-to-innings composite foreign key references `(matchId, id)`, so a ball cannot point at an innings from a different match. `@@unique([matchId, seq])` enforces match-wide sequence uniqueness. The `Match.nextBallSeq` counter is the transactional allocation point: increment it and insert the ball in one database transaction. A rolled-back transaction also rolls back the sequence increment. Persist the row before publishing it in a future realtime layer.

For imported events, `sourceProvider`, `sourceEventId` and `sourceDetails` preserve origin identity and source payload. Corrections are append-only ball rows linked by `correctionOfId`; a void correction sets `isVoided`. A score projection follows the correction chain and uses the newest non-void version, rather than counting both original and corrected records. The unique correction link permits at most one immediate successor per version, allowing later corrections to form a chain.

## Enums

- `MatchSource`: `OFFICIAL`, `SIMULATED`, `HISTORICAL`.
- `MatchFormat`: `T20`, `ODI`, `TEST`. The initial engine will enforce T20 limits; the other values support imported records.
- `MatchStatus`: `SCHEDULED`, `LIVE`, `COMPLETED`, `ABANDONED`.
- `MatchResultType`: `WIN`, `TIE`, `DRAW`, `NO_RESULT` (optional until a result exists).
- `TossDecision`: `BAT`, `BOWL`.
- `InningsStatus`: `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`.
- `ExtraType`: `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`, `PENALTY`. For a no-ball with byes/leg-byes, `NO_BALL` is the primary type, `extraRuns` stores all extras, and `sourceDetails` can preserve the detailed split.
- `WicketType`: common dismissal kinds plus `OTHER`; a non-null value records a wicket. Dismissed batter and fielder references are nullable because imported scorecards can omit identities.

## Scoring rules implemented by M2.2

Each accepted delivery stores `batterRuns`, `extraRuns`, `totalRuns`, `extraType` and `legalDelivery`. The database migration adds checks that run values are non-negative, total runs equal batter runs plus extras, and wides/no-balls are illegal deliveries. Application validation will enforce cricket-specific dismissal legality.

| Delivery | Batter runs | Team extras | Legal ball? |
| --- | ---: | ---: | --- |
| Dot, single, double, four or six off the bat | Runs off bat | 0 | Yes |
| Wide | 0 | Wide penalty plus completed wide runs | No |
| No-ball, runs off bat | Runs off bat | No-ball penalty plus any other extras | No |
| Bye | 0 | All bye runs | Yes |
| Leg-bye | 0 | All leg-bye runs | Yes |
| No-ball plus bye/leg-bye | Not accepted by the current engine; the schema cannot identify both categories | Requires a schema change before accepting | No |

`totalRuns` is always `batterRuns + extraRuns`. A wide or no-ball costs at least one extra run. Byes and leg-byes are legal unless the delivery is also a no-ball. Only legal deliveries increment the legal-ball count. Overs display as `floor(legalBalls / 6).remainder(legalBalls % 6)`; for example, 19 legal balls is `3.1` overs. Run rate is `teamRuns * 6 / legalBalls`; it is undefined before a legal ball has been bowled. Never calculate overs from total delivery rows.

The M2.2 validator rejects a no-ball whose `extraRuns` exceeds its one-run penalty. With only one `extraType` and one aggregate `extraRuns`, it cannot distinguish the no-ball penalty from byes or leg-byes. The smallest safe follow-up is an `extrasBreakdown` JSONB field with a validated list of `{ type, runs }` components, and a check that component runs sum to `extraRuns`. Until that is migrated, the engine does not accept the combined case or mislabel all of it as no-ball extras.

A wicket is an event with a non-null `wicketType`; count at most one wicket for that delivery. Run-outs require an explicit `dismissedPlayerId`, which may be the striker or non-striker. The validator rejects ordinary caught, bowled, LBW and stumped dismissals on a no-ball; only run-out, obstructing the field and hit-the-ball-twice are accepted. On a wide, only hit-wicket, obstructing the field, run-out and stumped are accepted. It rejects timed-out and retired-out as they are not delivery dismissals. It does not infer a wicket merely from runs or delivery type.

When `freeHitAfterNoBall` is enabled (T20/ODI), a no-ball makes the next delivery a free hit. If that delivery is a wide or no-ball, the free hit carries forward. A free-hit delivery uses no-ball dismissal restrictions even when the delivery itself is wide. This state is derived from the corrected ordered event history, so replay does not require a separately persisted flag.

For the first T20 engine, an innings ends when the side is all out (10 wickets), reaches its legal-ball limit, or a chase reaches its target. `targetRuns` means the total score required to win (first-innings total plus one for a normal chase). A tie occurs when both innings finish level; super-over orchestration is a later match-flow feature. A chase reaching the target wins immediately. The winning side and result are derived from innings states and persisted delivery totals. An abandoned match uses `ABANDONED`; a completed match without a winner can be `TIE` or `NO_RESULT`. Target and over limit are stored as innings rules, while score remains reproducible from delivery events.

## Source-independent engine architecture

Official imports, historical imports and the simulator must normalize input into the same validated delivery command. The scoring projection consumes persisted canonical ball events in ascending `seq` order and derives totals, legal balls, wickets, overs, run rate and chase state. It does not call external APIs. Source adapters may fetch or parse data outside this engine, but they cannot provide a separate score calculation path.

## Curated demo catalogue and match

The initial demo seed is a curated local catalogue of India, Australia, England and South Africa, with eleven recognizable players per side and batting, wicket-keeping, all-rounder or bowling roles. It is seed data for exercising the application, not a current squad declaration or an official score feed. Seed IDs and country/team keys make repeated runs idempotent; unrelated rows are retained.

The featured demo is a sequence of retained `SIMULATED` T20 match cycles: India bats first and Australia chases at the fictional `Krikbuzz Demo Oval`. Completed match rows and ball history are retained. The stable `demo` read/realtime alias resolves to the active live cycle; later cycles have unique persisted match IDs and continue the prior cycle's increasing ball sequence. A PostgreSQL advisory transaction lock prevents duplicate cycle creation, and one database-backed coordinator lease permits one process to simulate the lineage. Delivery persistence checks that coordinator lease while locking its row. All cycles must remain labelled simulated and must not be presented as official cricket fixtures.

## Realtime match delivery

M3 uses one in-process match-scoped hub for persisted ball events. `persistDelivery` invokes the publisher only after its Prisma transaction commits. WebSocket viewers subscribe to one match; reconnect recovery registers a buffer first, captures the database high-water sequence, reads all intervening rows in bounded ascending pages, then flushes buffered live events in sequence order while suppressing duplicates. A slow socket is closed so it can recover again from its last delivered `seq`; events are not silently skipped.

`GET /api/matches/:id` returns a current authoritative score projection. `GET /api/matches/:id/balls?since=N` returns chronological delivery history for commentary. The snapshot catches the scoreboard up directly; clients need not animate missed balls. Realtime fan-out is single-instance: running multiple backend processes requires shared event distribution and coordinated ownership, which is deferred.

For writes, `persistDelivery` uses one Prisma transaction: it atomically increments `Match.nextBallSeq`, inserts the event, reloads the innings history in sequence order, reprojects the innings, and updates innings and match status/result. If any validation or database operation fails, the transaction rolls back both the event and sequence allocation. Only after commit can a future WebSocket publisher fan it out. Imported corrections append a new sequence and reference the corrected row so historical replay can explain what changed.

`calculateInnings` is a pure projection over persisted events. It first verifies unique IDs and sequences, validates corrections, and selects the leaf version of each correction chain. Voided leaves remove that delivery. Each chain is placed at its original sequence position, so corrections never count both versions. Delivery rows after the first terminal event are ignored by projection; the persistence service blocks new non-correction deliveries after completion. Match result calculation currently covers a two-innings limited-overs match and returns a win margin or tie; declarations, follow-on rules, DLS, super overs and Test draws are not part of this engine.
