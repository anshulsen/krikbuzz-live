# Krikbuzz Live — Competition Walkthrough

## Demo run

1. Open the live-scores or `/matches` page and confirm the `Simulated` label before opening the `demo` Match Centre.
2. Follow the persisted ball feed, scorecard, commentary, and the connection indicator. A demo cycle is simulated data, not an official fixture.
3. Sign in as a fan to try next-over predictions, match-scoped chat, the public leaderboard, and Ask the Match. Ask about the current score, top scorer, or top wicket taker. Unsupported questions return: `I can't answer that from the match data.`
4. Disconnect and reconnect the browser while the demo is running. The client resumes from its last sequence; replay is ordered by persisted match sequence and duplicate events are ignored. A fresh connection during an empty new cycle starts at that cycle's carried sequence floor, while an older reconnect cursor can replay the retained cycle lineage.
5. Confirm that a fan cannot use the admin-only simulation endpoint. Admin provisioning is an operator action documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md); do not expose its credentials in a demonstration.

## Grounding and moderation

- Ball events are persisted before they are broadcast. Commentary fallback lines and score projections use persisted delivery facts.
- Ask the Match accepts only backend-generated fact IDs. The final answer is composed from the selected stored facts; model prose and invented values are not rendered. Unsupported questions use the fixed refusal above.
- Chat uses local moderation when Gemini is unavailable. Verify the ordinary cricket-banter allowance separately from the English/Hinglish direct-insult rejection.

## Scale limits to disclose

At 100,000 concurrent fans, the first material limits are the current process-local WebSocket subscriber/fanout model and the single-process simulator lease/worker design. A single backend instance is required for this MVP; multi-instance fanout and simulator coordination are not implemented. Database read amplification, connection capacity, and provider quotas also require measured load testing before claiming that scale. No 100,000-fan capacity is asserted by local tests.

## Verification boundary

Automated tests and local builds are evidence of local behavior only. Before presenting a deployment as working, separately verify the hosted frontend deep-link refresh, API/database health, CORS, secure WebSocket connection, reconnect replay, and authenticated fan flows using the deployed URLs and test accounts. This repository has not been deployed or production-verified from the current workspace.
