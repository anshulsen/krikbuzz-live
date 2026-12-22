import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateMatchResult } from "../src/cricket/result.js";
import { calculateInnings } from "../src/cricket/scoring.js";
import type { DeliveryCommand, PersistedDelivery } from "../src/cricket/types.js";
import { DeliveryValidationError, UnsupportedDeliveryError, validateDelivery } from "../src/cricket/validation.js";

function delivery(seq: number, overrides: Partial<PersistedDelivery> = {}): PersistedDelivery {
  return {
    id: `ball-${seq}`,
    matchId: "match-1",
    inningsId: "innings-1",
    seq,
    overIndex: 0,
    deliveryIndex: seq,
    batterId: "striker",
    nonStrikerId: "runner",
    bowlerId: "bowler",
    batterRuns: 0,
    extraType: null,
    extraRuns: 0,
    totalRuns: 0,
    wicketType: null,
    dismissedPlayerId: null,
    fielderId: null,
    legalDelivery: true,
    correctionOfId: null,
    isVoided: false,
    ...overrides,
  };
}

function runs(seq: number, batterRuns: number, extraType: PersistedDelivery["extraType"] = null, extraRuns = 0) {
  return delivery(seq, {
    batterRuns,
    extraType,
    extraRuns,
    totalRuns: batterRuns + extraRuns,
    legalDelivery: extraType !== "NO_BALL" && extraType !== "WIDE",
  });
}

const unlimited = { oversLimit: null, targetRuns: null } as const;

describe("deterministic innings scoring", () => {
  it("scores six legal dot balls as 1.0 overs with zero run rate", () => {
    const score = calculateInnings(Array.from({ length: 6 }, (_, index) => delivery(index + 1)), unlimited);
    assert.equal(score.totalRuns, 0);
    assert.equal(score.batterRuns, 0);
    assert.equal(score.wickets, 0);
    assert.equal(score.legalBalls, 6);
    assert.equal(score.overs, "1.0");
    assert.equal(score.runRate, 0);
    assert.equal(score.status, "IN_PROGRESS");
  });

  it("adds singles, doubles, boundaries and sixes to batter and team totals", () => {
    const score = calculateInnings([runs(1, 1), runs(2, 2), runs(3, 4), runs(4, 6)], unlimited);
    assert.equal(score.totalRuns, 13);
    assert.equal(score.batterRuns, 13);
    assert.equal(score.batterRunsByPlayer.striker, 13);
    assert.equal(score.legalBalls, 4);
    assert.equal(score.overs, "0.4");
    assert.equal(score.runRate, 19.5);
  });

  it("formats 19 legal deliveries as 3.1 overs without using decimal overs internally", () => {
    const score = calculateInnings(Array.from({ length: 19 }, (_, index) => delivery(index + 1)), unlimited);
    assert.equal(score.legalBalls, 19);
    assert.equal(score.completedOvers, 3);
    assert.equal(score.ballsInCurrentOver, 1);
    assert.equal(score.overs, "3.1");
  });

  it("does not count a wide as legal and counts its completed wide runs as extras", () => {
    const score = calculateInnings([
      delivery(1, { extraType: "WIDE", extraRuns: 3, totalRuns: 3, legalDelivery: false }),
      delivery(2),
    ], unlimited);
    assert.equal(score.totalRuns, 3);
    assert.equal(score.extras.wide, 3);
    assert.equal(score.extras.total, 3);
    assert.equal(score.legalBalls, 1);
    assert.equal(score.overs, "0.1");
  });

  it("does not count a no-ball as legal and keeps batter runs separate", () => {
    const score = calculateInnings([
      runs(1, 4, "NO_BALL", 1),
      delivery(2),
    ], unlimited);
    assert.equal(score.totalRuns, 5);
    assert.equal(score.batterRuns, 4);
    assert.equal(score.extras.noBall, 1);
    assert.equal(score.legalBalls, 1);
  });

  it("counts byes and leg-byes as extras on legal deliveries", () => {
    const score = calculateInnings([
      runs(1, 0, "BYE", 2),
      runs(2, 0, "LEG_BYE", 1),
    ], unlimited);
    assert.equal(score.totalRuns, 3);
    assert.equal(score.batterRuns, 0);
    assert.equal(score.extras.bye, 2);
    assert.equal(score.extras.legBye, 1);
    assert.equal(score.legalBalls, 2);
  });

  it("rejects no-ball plus bye/leg-bye amounts that the schema cannot split", () => {
    const combinedNoBall = delivery(1, {
      extraType: "NO_BALL", extraRuns: 2, totalRuns: 2, legalDelivery: false,
    });
    assert.throws(() => calculateInnings([combinedNoBall], unlimited), UnsupportedDeliveryError);
  });

  it("aggregates multiple extra categories independently", () => {
    const score = calculateInnings([
      delivery(1, { extraType: "WIDE", extraRuns: 2, totalRuns: 2, legalDelivery: false }),
      runs(2, 0, "NO_BALL", 1),
      runs(3, 0, "BYE", 3),
      runs(4, 0, "LEG_BYE", 2),
      runs(5, 0, "PENALTY", 5),
    ], unlimited);
    assert.equal(score.totalRuns, 13);
    assert.deepEqual(score.extras, { wide: 2, noBall: 1, bye: 3, legBye: 2, penalty: 5, total: 13 });
    assert.equal(score.legalBalls, 3);
  });

  it("records a run-out of the non-striker without changing the striker identity", () => {
    const score = calculateInnings([delivery(1, {
      batterRuns: 1,
      totalRuns: 1,
      wicketType: "RUN_OUT",
      dismissedPlayerId: "runner",
    })], unlimited);
    assert.equal(score.totalRuns, 1);
    assert.equal(score.wickets, 1);
    assert.deepEqual(score.dismissedPlayerIds, ["runner"]);
    assert.equal(score.legalBalls, 1);
  });

  it("completes an innings at ten wickets and ignores later rows in the log", () => {
    const events = Array.from({ length: 11 }, (_, index) => delivery(index + 1, {
      batterId: `batter-${index}`,
      wicketType: index < 10 ? "BOWLED" : null,
      dismissedPlayerId: index < 10 ? `batter-${index}` : null,
    }));
    const score = calculateInnings(events, unlimited);
    assert.equal(score.wickets, 10);
    assert.equal(score.legalBalls, 10);
    assert.equal(score.status, "COMPLETED");
    assert.equal(score.completionReason, "ALL_OUT");
  });

  it("completes at the legal-ball limit, not at the raw delivery count", () => {
    const events = [
      delivery(1, { extraType: "WIDE", extraRuns: 1, totalRuns: 1, legalDelivery: false }),
      ...Array.from({ length: 6 }, (_, index) => delivery(index + 2, { overIndex: 0, deliveryIndex: index + 2 })),
    ];
    const score = calculateInnings(events, { oversLimit: 1, targetRuns: null });
    assert.equal(score.legalBalls, 6);
    assert.equal(score.totalRuns, 1);
    assert.equal(score.overs, "1.0");
    assert.equal(score.status, "COMPLETED");
    assert.equal(score.completionReason, "OVER_LIMIT");
  });

  it("completes a successful chase immediately and identifies the winner", () => {
    const first = calculateInnings([runs(1, 4), runs(2, 6), ...Array.from({ length: 4 }, (_, i) => delivery(i + 3))], {
      oversLimit: 1, targetRuns: null,
    });
    const second = calculateInnings([runs(7, 6), runs(8, 5), delivery(9)], { oversLimit: 1, targetRuns: 11 });
    assert.equal(first.totalRuns, 10);
    assert.equal(second.totalRuns, 11);
    assert.equal(second.status, "COMPLETED");
    assert.equal(second.completionReason, "TARGET_REACHED");
    assert.equal(second.runsRequired, 0);
    assert.deepEqual(calculateMatchResult("team-a", "team-b", [
      { inningsNumber: 1, battingTeamId: "team-a", projection: first },
      { inningsNumber: 2, battingTeamId: "team-b", projection: second },
    ]), { resultType: "WIN", winnerTeamId: "team-b", margin: { type: "WICKETS", value: 10 } });
  });

  it("calculates an unsuccessful chase and a runs margin", () => {
    const first = calculateInnings([runs(1, 10), ...Array.from({ length: 5 }, (_, i) => delivery(i + 2))], {
      oversLimit: 1, targetRuns: null,
    });
    const second = calculateInnings(Array.from({ length: 6 }, (_, i) => runs(i + 7, 1)), {
      oversLimit: 1, targetRuns: 11,
    });
    assert.equal(second.totalRuns, 6);
    assert.equal(second.status, "COMPLETED");
    assert.equal(second.completionReason, "OVER_LIMIT");
    assert.deepEqual(calculateMatchResult("team-a", "team-b", [
      { inningsNumber: 1, battingTeamId: "team-a", projection: first },
      { inningsNumber: 2, battingTeamId: "team-b", projection: second },
    ]), { resultType: "WIN", winnerTeamId: "team-a", margin: { type: "RUNS", value: 4 } });
  });

  it("returns a tie when both limited-overs innings finish level", () => {
    const first = calculateInnings([runs(1, 2), ...Array.from({ length: 5 }, (_, i) => delivery(i + 2))], {
      oversLimit: 1, targetRuns: null,
    });
    const second = calculateInnings([runs(7, 2), ...Array.from({ length: 5 }, (_, i) => delivery(i + 8))], {
      oversLimit: 1, targetRuns: 3,
    });
    assert.equal(first.status, "COMPLETED");
    assert.equal(second.status, "COMPLETED");
    assert.deepEqual(calculateMatchResult("team-a", "team-b", [
      { inningsNumber: 1, battingTeamId: "team-a", projection: first },
      { inningsNumber: 2, battingTeamId: "team-b", projection: second },
    ]), { resultType: "TIE", winnerTeamId: null, margin: null });
  });

  it("returns a null run rate before any legal delivery", () => {
    const score = calculateInnings([], unlimited);
    assert.equal(score.legalBalls, 0);
    assert.equal(score.overs, "0.0");
    assert.equal(score.runRate, null);
    assert.equal(score.status, "NOT_STARTED");
  });

  it("rejects negative and inconsistent run values", () => {
    assert.throws(() => validateDelivery(delivery(1, { batterRuns: -1 })), DeliveryValidationError);
    assert.throws(() => validateDelivery(delivery(1, { batterRuns: 2, totalRuns: 1 })), /totalRuns must equal/);
  });

  it("replaces a corrected delivery at its original position without double counting", () => {
    const original = runs(1, 1);
    const later = runs(2, 2);
    const correction = runs(3, 4);
    correction.id = "correction-1";
    correction.correctionOfId = original.id;
    correction.deliveryIndex = original.deliveryIndex;
    const score = calculateInnings([original, later, correction], unlimited);
    assert.equal(score.totalRuns, 6);
    assert.equal(score.batterRuns, 6);
    assert.equal(score.legalBalls, 2);
  });

  it("removes a voided delivery during correction replay", () => {
    const original = runs(1, 4);
    const voidCorrection = delivery(2, {
      id: "void-1",
      correctionOfId: original.id,
      batterId: null,
      nonStrikerId: null,
      legalDelivery: false,
      isVoided: true,
    });
    const score = calculateInnings([original, voidCorrection], unlimited);
    assert.equal(score.totalRuns, 0);
    assert.equal(score.legalBalls, 0);
    assert.equal(score.status, "NOT_STARTED");
  });

  it("orders events by sequence and rejects duplicate sequence numbers", () => {
    const first = delivery(1, { batterRuns: 6, totalRuns: 6 });
    const second = delivery(2, { batterRuns: 2, totalRuns: 2 });
    const score = calculateInnings([second, first], { oversLimit: 1, targetRuns: 5 });
    assert.equal(score.totalRuns, 6);
    assert.equal(score.legalBalls, 1);
    assert.equal(score.completionReason, "TARGET_REACHED");
    assert.throws(() => calculateInnings([first, { ...second, id: "duplicate-seq", seq: first.seq }], unlimited), /Duplicate sequence/);
  });

  it("rejects caught from a no-ball and a wide", () => {
    assert.throws(() => validateDelivery(delivery(1, {
      extraType: "NO_BALL", extraRuns: 1, totalRuns: 1, legalDelivery: false, wicketType: "CAUGHT", dismissedPlayerId: "striker",
    })), /not valid from a no-ball/);
    assert.throws(() => validateDelivery(delivery(1, {
      extraType: "WIDE", extraRuns: 1, totalRuns: 1, legalDelivery: false, wicketType: "CAUGHT", dismissedPlayerId: "striker",
    })), /not valid from a wide/);
  });

  it("applies free-hit dismissal limits to the next delivery, including a wide", () => {
    const noBall = runs(1, 0, "NO_BALL", 1);
    const wideStumping = delivery(2, {
      extraType: "WIDE", extraRuns: 1, totalRuns: 1, legalDelivery: false,
      wicketType: "STUMPED", dismissedPlayerId: "striker",
    });
    assert.throws(() => calculateInnings([noBall, wideStumping], unlimited), /Only no-ball dismissal types are valid on a free hit/);

    const noBallRunOut = delivery(2, {
      extraType: "WIDE", extraRuns: 1, totalRuns: 1, legalDelivery: false,
      wicketType: "RUN_OUT", dismissedPlayerId: "runner",
    });
    const caughtNext = delivery(3, { wicketType: "CAUGHT", dismissedPlayerId: "striker" });
    assert.throws(() => calculateInnings([noBall, noBallRunOut, caughtNext], unlimited), /Only no-ball dismissal types are valid on a free hit/);
  });

  it("allows a wide stumping when no free hit is active", () => {
    const score = calculateInnings([delivery(1, {
      extraType: "WIDE", extraRuns: 1, totalRuns: 1, legalDelivery: false,
      wicketType: "STUMPED", dismissedPlayerId: "striker",
    })], { ...unlimited, freeHitAfterNoBall: false });
    assert.equal(score.wickets, 1);
    assert.equal(score.extras.wide, 1);
    assert.equal(score.legalBalls, 0);
  });
});
