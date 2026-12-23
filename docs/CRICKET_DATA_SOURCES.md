# Cricket data integration policy

This document separates reusable UI code from cricket data, bulk datasets and licensed live feeds. Simulated match scoring remains an internal engine and must not depend on a provider.

## Candidate source assessment

| Source | Kind | Useful for | Constraints / status |
| --- | --- | --- | --- |
| [Cricsheet JSON match data](https://cricsheet.org/downloads/) | Downloadable historical dataset | Ball-by-ball match replay, innings, outcomes and match participants in the official JSON format | Current non-XML downloads carry the Open Data Commons Attribution License (ODbL). Keep the archive's `LICENSE.txt`, version and attribution. Assess ODbL attribution and share-alike duties before publishing a derived database. Coverage is substantial but not complete; the download page records withheld matches. Historical only, never a live dependency. |
| [Cricsheet People Register](https://cricsheet.org/register/) | Downloadable identity data | Cricsheet stable person IDs, name variants, and cross-source IDs when known | ODbL. It is not a grant to copy the linked third-party sites' player profiles, photos or data. IDs are incomplete for some sources and the register covers people present in Cricsheet/CSAP data, not every professional player. |
| [Cricsheet Venue Register](https://cricsheet.org/register/) | Downloadable identity data | Stable venue IDs and historical venue aliases | ODbL; currently incomplete and populated as venues are encountered. |
| [Sportradar Cricket API](https://developer.sportradar.com/cricket/reference/cricket-overview) | Commercial live/historical API | Live ball events, schedules, teams, players, statistics and historic feeds | Authenticated, contract/licence controlled. Sportradar documents official ICC, ECB and Caribbean Premier League coverage for its upgraded v2 feed; verify competition, territory, display and retention rights in the actual order. No product-provider call belongs inside the scoring engine. |
| [Sportmonks Cricket API](https://www.sportmonks.com/cricket-api/) | Commercial live/historical API | REST/JSON livescores, balls, lineups, player/team stats and historical fixtures | Paid plans and tournament coverage limits; current pricing and request limits can change. Verify exact league coverage, attribution, image usage, caching and redistribution terms before selection. |
| [Roanuz Cricket API](https://www.cricketapi.com/docs/guides/Concept/) | Commercial API | Live match data and league/player feeds | API access is license- and price-configured. Check actual coverage and permitted display/cache/redistribution for each app before use. |
| [CricketData.org API terms](https://cricketdata.org/terms-of-use/) | Freemium/paid external API | Trial/reference for fixtures, scorecards and player/team endpoints | Terms state free service is personal/non-commercial, commercial use requires paid credits, and provider is not affiliated with boards/ICC/leagues. Treat as an evaluation option only until written rights for intended commercial/public display, derived storage and imagery are confirmed. |

Cricsheet JSON is the first choice for a permitted historical import because it is structured, ball-level, versioned and can be ingested offline. The JSON format is the project's primary/current format; YAML is legacy and XML/CSV formats are described as experimental. Review each archive's included licence and current coverage before import. Cricsheet's 2026 licensing notice says JSON/YAML/CSV use ODbL, while XML remains CC BY 4.0.

## Player identity and attribution strategy

1. Keep our internal `Player.id` stable. Store source identities separately as `(provider, entity type, external ID)`, unique per provider and entity type; never use a display name as a key.
2. Prefer Cricsheet's person identifier for Cricsheet match imports and preserve its name variants as source aliases. Import cross-source IDs only as identifiers; do not use those IDs to fetch or republish another provider's content without that provider's permission.
3. Store import source, source record ID, dataset/format revision, import timestamp and licence URL with each batch. Preserve the original file or its checksum and transformation version in controlled import storage.
4. Show concise source attribution on historical data views and in the project data notice. Include a machine-readable attribution record in the import manifest. Confirm ODbL obligations for any public derived database before production distribution.
5. Do not scrape Cricbuzz or copy proprietary photos, editorial commentary, logos or scorecards. Player/team photographs and crests require separate rights even when names or match facts are sourced elsewhere.

For a paid live feed, the backend should own credentials, polling/streaming, rate limits, caching, provider failure handling and normalization. Persist provider identity and source timestamps, then serve our own API. This does not apply to SIMULATED matches: simulation stays self-contained.

## Import outline

- Download only the required Cricsheet competition/format archive; retain its `LICENSE.txt` and verify the source page's current licence and exclusions.
- Validate the JSON schema version and required fields, then parse into a staging dataset. Keep raw source files immutable and record a content hash.
- Resolve teams, players, venues and matches through explicit provider IDs first; queue unresolved or ambiguous identities for review instead of fuzzy auto-merging.
- Convert innings/ball outcomes with a versioned import adapter and compare computed innings totals/results against source metadata. Rejected rows go to an import report; do not silently drop them.
- Promote an import atomically after validation. Mark the match `HISTORICAL` and retain source references/attribution. Never put historical deliveries into the simulator's live sequence space without an explicit product design.

## Current domain gaps (proposal only; no schema change made)

- **Countries:** `Country` has unique `name` and custom three-letter `code`; there is no ISO alpha-2 field or explicit flag code. `Team.countryId` is nullable but does not say whether it represents a national side, franchise home country or something else.
- **Teams:** the nullable `Team.kind` field now distinguishes `NATIONAL`, `FRANCHISE`, and `DOMESTIC`; existing unclassified rows remain `null`. Provider identity, alias/abbreviation history, validity periods, and competition membership are still absent. A future identity plus alias model can add those without inferring team kind from names.
- **Players:** `Player` has one nullable current `teamId`, `countryId`, display/full names and a broad role enum. It has no external identity mapping, aliases, batting/bowling styles, handedness, dates, or time-bounded squad history. Historical teams need a membership/contract join model, not overwriting `teamId`.
- **Series/competition:** `Series` has name, season, country and dates but no parent competition/tournament hierarchy, provider IDs or source provenance.
- **Venues:** matches keep venue as a string; there is no first-class venue, country/city or alias relationship.
- **Matches:** `source` and `format` are modeled, and `seriesId` exists. Match has no provider match ID/source revision or historical source-file reference. `Ball` already has `sourceProvider`, `sourceEventId`, JSON source details and correction fields, which are useful for an import adapter.

Potential additive follow-up: `TeamKind`, a generic external-identity table for teams/players/series/matches/venues, aliases, a first-class Venue, player-team history, batting/bowling style fields, and match import provenance. Design and migrate these separately after selecting actual data providers. Do not infer a franchise's national flag from its country relation.
