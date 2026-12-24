import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateDelivery, runSimulatorStep, type SimulatorMatch, type SimulatorRepository } from "../src/cricket/simulator.js";
import type { DeliveryCommand, PersistedDelivery } from "../src/cricket/types.js";

const fixed = (value: number) => () => value;
const context = {
  matchId: "m", inningsId: "i", overIndex: 0, deliveryIndex: 1,
  batterId: "a1", nonStrikerId: "a2", bowlerId: "b1",
  availableBatterIds: ["a1", "a2", "a3"], dismissedPlayerIds: [],
};
function ball(overrides: Partial<PersistedDelivery> = {}): PersistedDelivery {
  return {
    id: "ball-1", matchId: "m", inningsId: "i1", seq: 1, overIndex: 0, deliveryIndex: 1,
    batterId: "a1", nonStrikerId: "a2", bowlerId: "b1", batterRuns: 0, extraType: null,
    extraRuns: 0, totalRuns: 0, wicketType: null, dismissedPlayerId: null, fielderId: null,
    legalDelivery: true, correctionOfId: null, isVoided: false, ...overrides,
  };
}
function innings(id: string, number: number, batting: string, bowling: string, status = "NOT_STARTED", balls: PersistedDelivery[] = [], targetRuns: number | null = null) {
  return { id, inningsNumber: number, battingTeamId: batting, bowlingTeamId: bowling, status, oversLimit: 1, targetRuns, balls };
}
function match(entries: SimulatorMatch["innings"] = []): SimulatorMatch {
  return { id: "m", source: "SIMULATED", format: "T20", status: "LIVE", teamAId: "A", teamBId: "B", tossWinnerTeamId: null, tossDecision: null, innings: entries };
}
function repository(initial: SimulatorMatch): SimulatorRepository & { created: Parameters<SimulatorRepository["createInnings"]>[0][]; persisted: unknown[] } {
  let current = initial;
  const created: Parameters<SimulatorRepository["createInnings"]>[0][] = [];
  const persisted: unknown[] = [];
  return {
    created, persisted,
    async loadMatch() { return current; },
    async createInnings(input) {
      created.push(input);
      const entry = innings(`i${input.inningsNumber}`, input.inningsNumber, input.battingTeamId, input.bowlingTeamId, "NOT_STARTED", [], input.targetRuns);
      current = { ...current, innings: [...current.innings, entry] };
      return entry;
    },
    async updateInningsTarget(input) {
      const updated = current.innings.map((entry) => entry.id === input.inningsId ? { ...entry, targetRuns: input.targetRuns } : entry).find((entry) => entry.id === input.inningsId)!;
      current = { ...current, innings: current.innings.map((entry) => entry.id === input.inningsId ? updated : entry) };
      return updated;
    },
    async loadLineup(teamId) { return teamId === "A" ? ["a1", "a2", "a3", "a4"] : ["b1", "b2", "b3", "b4"]; },
    async persist(command: DeliveryCommand) {
      const nextSeq = current.innings.flatMap((entry) => entry.balls).reduce((max, item) => Math.max(max, item.seq), 0) + 1;
      const saved = { ...command, id: `saved-${nextSeq}`, seq: nextSeq } as PersistedDelivery;
      current = { ...current, innings: current.innings.map((entry) => entry.id === command.inningsId ? { ...entry, balls: [...entry.balls, saved] } : entry) };
      persisted.push(saved);
    },
  };
}

describe("T20 simulator", () => {
  it("generates the same delivery from the same deterministic RNG", () => {
    const sequence = [0.5, 0.9];
    const makeRng = () => { let i = 0; return () => sequence[i++] ?? 0.99; };
    assert.deepEqual(generateDelivery(context, makeRng()), generateDelivery(context, makeRng()));
  });

  it("generates a valid delivery with active batter and bowler references", () => {
    const wide = generateDelivery(context, fixed(0.96));
    assert.equal(wide.extraType, "WIDE");
    assert.equal(wide.legalDelivery, false);
    assert.equal(wide.batterId, "a1");
    assert.equal(wide.nonStrikerId, "a2");
    assert.equal(wide.bowlerId, "b1");
    assert.equal(wide.totalRuns, wide.batterRuns + wide.extraRuns);
  });

  it("uses lineup members and only generates supported wicket forms", () => {
    const wicket = generateDelivery(context, (() => { let n = 0; return () => [0, 0][n++] ?? 0; })());
    assert.equal(wicket.wicketType, "BOWLED");
    assert.equal(wicket.dismissedPlayerId, "a1");
    assert.ok(context.availableBatterIds.includes(wicket.batterId!));
  });

  it("keeps an illegal delivery on the same legal-ball position next step", async () => {
    const repo = repository(match([innings("i1", 1, "A", "B")]));
    const step = await runSimulatorStep(repo, "m", fixed(0.96));
    assert.equal(step.status, "DELIVERY");
    if (step.status === "DELIVERY") assert.equal(step.delivery.legalDelivery, false);
    const next = await runSimulatorStep(repo, "m", fixed(0.1));
    assert.equal(next.status, "DELIVERY");
    if (next.status === "DELIVERY") {
      assert.equal(next.delivery.overIndex, 0);
      assert.equal(next.delivery.deliveryIndex, 2);
    }
  });

  it("does not rotate strike on a wide penalty alone", async () => {
    const wide = ball({ seq: 1, legalDelivery: false, extraType: "WIDE", extraRuns: 1, totalRuns: 1, batterRuns: 0 });
    const repo = repository(match([innings("i1", 1, "A", "B", "IN_PROGRESS", [wide])]));
    const next = await runSimulatorStep(repo, "m", fixed(0.01));
    assert.equal(next.status, "DELIVERY");
    if (next.status === "DELIVERY") {
      assert.equal(next.delivery.batterId, "a1");
      assert.equal(next.delivery.nonStrikerId, "a2");
    }
  });

  it("does not rotate strike on a no-ball penalty alone, but rotates on batter runs", async () => {
    const penaltyOnly = ball({ seq: 1, legalDelivery: false, extraType: "NO_BALL", extraRuns: 1, totalRuns: 1, batterRuns: 0 });
    const penaltyRepo = repository(match([innings("i1", 1, "A", "B", "IN_PROGRESS", [penaltyOnly])]));
    const afterPenalty = await runSimulatorStep(penaltyRepo, "m", fixed(0.01));
    assert.equal(afterPenalty.status, "DELIVERY");
    if (afterPenalty.status === "DELIVERY") {
      assert.equal(afterPenalty.delivery.batterId, "a1");
      assert.equal(afterPenalty.delivery.nonStrikerId, "a2");
    }

    const batterRun = ball({ seq: 1, legalDelivery: false, extraType: "NO_BALL", extraRuns: 1, totalRuns: 2, batterRuns: 1 });
    const runRepo = repository(match([innings("i1", 1, "A", "B", "IN_PROGRESS", [batterRun])]));
    const afterRun = await runSimulatorStep(runRepo, "m", fixed(0.01));
    assert.equal(afterRun.status, "DELIVERY");
    if (afterRun.status === "DELIVERY") {
      assert.equal(afterRun.delivery.batterId, "a2");
      assert.equal(afterRun.delivery.nonStrikerId, "a1");
    }
  });

  it("switches teams and sets the second innings target to first score plus one", async () => {
    const first = innings("i1", 1, "A", "B", "COMPLETED", [
      ...Array.from({ length: 6 }, (_, index) => ball({ id: `x${index}`, seq: index + 1, deliveryIndex: index + 1, batterRuns: index === 0 ? 4 : 0, totalRuns: index === 0 ? 4 : 0 })),
    ]);
    const repo = repository(match([first]));
    const step = await runSimulatorStep(repo, "m", fixed(0));
    assert.equal(step.status, "DELIVERY");
    assert.deepEqual(repo.created[0], { matchId: "m", inningsNumber: 2, battingTeamId: "B", bowlingTeamId: "A", oversLimit: 20, targetRuns: 5 });
  });

  it("sets the target on a pre-created second innings only after the first is complete", async () => {
    const first = innings("i1", 1, "A", "B", "COMPLETED", Array.from({ length: 6 }, (_, index) => ball({ id: `first-${index}`, seq: index + 1, deliveryIndex: index + 1, batterRuns: index === 0 ? 4 : 0, totalRuns: index === 0 ? 4 : 0 })));
    const second = innings("i2", 2, "B", "A", "NOT_STARTED", [], null);
    const repo = repository(match([first, second]));
    const step = await runSimulatorStep(repo, "m", fixed(0.1));
    assert.equal(step.status, "DELIVERY");
    if (step.status === "DELIVERY") assert.equal(step.delivery.inningsId, "i2");
    assert.equal(repo.persisted.length, 1);
    assert.equal(repo.created.length, 0);
  });

  it("uses a different bowler for each consecutive T20 over", async () => {
    const completedOver = Array.from({ length: 6 }, (_, index) => ball({ id: `o${index}`, seq: index + 1, deliveryIndex: index + 1 }));
    const first = innings("i1", 1, "A", "B", "IN_PROGRESS", completedOver);
    const repo = repository(match([first]));
    const step = await runSimulatorStep(repo, "m", fixed(0.1));
    assert.equal(step.status, "DELIVERY");
    if (step.status === "DELIVERY") assert.equal(step.delivery.bowlerId, "b2");
  });

  it("finishes a successful chase using the existing result calculation", async () => {
    const firstBalls = Array.from({ length: 6 }, (_, index) => ball({ id: `f${index}`, inningsId: "i1", seq: index + 1, deliveryIndex: index + 1, batterRuns: index === 0 ? 4 : 0, totalRuns: index === 0 ? 4 : 0 }));
    const chaseBall = ball({ id: "c1", inningsId: "i2", seq: 7, batterId: "b1", nonStrikerId: "b2", bowlerId: "a1", batterRuns: 5, totalRuns: 5 });
    const first = innings("i1", 1, "A", "B", "COMPLETED", firstBalls);
    const second = innings("i2", 2, "B", "A", "COMPLETED", [chaseBall], 5);
    const repo = repository({ ...match([first, second]), status: "LIVE" });
    const result = await runSimulatorStep(repo, "m");
    assert.equal(result.status, "COMPLETED");
    assert.deepEqual(result.result, { resultType: "WIN", winnerTeamId: "B", margin: { type: "WICKETS", value: 10 } });
  });

  it("reports match completion immediately from the committed persistence result", async () => {
    const repo = repository(match([innings("i1", 1, "A", "B", "COMPLETED", []), innings("i2", 2, "B", "A", "NOT_STARTED", [], 1)]));
    repo.persist = async () => ({ matchResult: { resultType: "WIN", winnerTeamId: "B", margin: { type: "WICKETS", value: 10 } } });
    const result = await runSimulatorStep(repo, "m", fixed(0));
    assert.equal(result.status, "COMPLETED");
    assert.deepEqual(result.result, { resultType: "WIN", winnerTeamId: "B", margin: { type: "WICKETS", value: 10 } });
  });

  it("does not persist after match completion", async () => {
    const repo = repository({ ...match(), status: "COMPLETED" });
    const result = await runSimulatorStep(repo, "m");
    assert.equal(result.status, "COMPLETED");
    assert.equal(repo.persisted.length, 0);
  });
});
