import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateScorecard } from "../src/cricket/scorecard.js";
import type { PersistedDelivery } from "../src/cricket/types.js";

function ball(seq: number, changes: Partial<PersistedDelivery> = {}): PersistedDelivery {
  return { id: `b${seq}`, matchId: "m", inningsId: "i", seq, overIndex: 0, deliveryIndex: seq, batterId: "bat", nonStrikerId: "runner", bowlerId: "bowl", batterRuns: 0, extraType: null, extraRuns: 0, totalRuns: 0, wicketType: null, dismissedPlayerId: null, fielderId: null, legalDelivery: true, correctionOfId: null, isVoided: false, ...changes };
}
const players = new Map([ ["bat", { id: "bat", name: "Batter" }], ["runner", { id: "runner", name: "Runner" }], ["bowl", { id: "bowl", name: "Bowler" }], ["field", { id: "field", name: "Fielder" }] ]);

describe("persisted innings scorecard", () => {
  it("derives batting, bowling, extras, dismissal and fall-of-wicket figures", () => {
    const rows = calculateScorecard([
      ball(1, { batterRuns: 4, totalRuns: 4 }),
      ball(2, { extraType: "WIDE", extraRuns: 1, totalRuns: 1, legalDelivery: false }),
      ball(3, { batterRuns: 2, extraType: "NO_BALL", extraRuns: 1, totalRuns: 3, legalDelivery: false }),
      ball(4, { batterRuns: 0, extraType: "BYE", extraRuns: 2, totalRuns: 2 }),
      ball(5, { batterId: "bat", wicketType: "RUN_OUT", dismissedPlayerId: "runner", fielderId: "field" }),
    ], players);
    assert.deepEqual(rows.batting[0], { playerId: "bat", name: "Batter", runs: 6, balls: 4, fours: 1, sixes: 0, dismissal: null, strikeRate: 150 });
    assert.deepEqual(rows.batting[1], { playerId: "runner", name: "Runner", runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: "run out (Fielder)", strikeRate: null });
    assert.deepEqual(rows.bowling[0], { playerId: "bowl", name: "Bowler", legalBalls: 3, maidens: 0, runs: 8, wickets: 0, overs: "0.3", economy: 16 });
    assert.deepEqual(rows.fallOfWickets, [{ wicket: 1, playerId: "runner", playerName: "Runner", score: 10, overs: "0.5" }]);
  });

  it("counts a maiden only after six legal deliveries and resolves corrections once", () => {
    const original = ball(1, { batterRuns: 4, totalRuns: 4 });
    const correction = ball(7, { id: "b7", correctionOfId: original.id, batterRuns: 0, totalRuns: 0, deliveryIndex: 1 });
    const rows = calculateScorecard([correction, ...Array.from({ length: 5 }, (_, index) => ball(index + 2, { deliveryIndex: index + 2 })) , original], players);
    assert.equal(rows.batting[0]?.runs, 0);
    assert.equal(rows.bowling[0]?.legalBalls, 6);
    assert.equal(rows.bowling[0]?.maidens, 1);
  });
});
