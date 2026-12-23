import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DemoSimulatorLifecycle, type DemoLifecycleDeps } from "../src/cricket/demo-lifecycle.js";
import { simulatorErrorDetails, SimulatorStageError, type SimulatorFailureStage } from "../src/cricket/simulator-diagnostics.js";
import { runSimulatorStep, type SimulatorMatch, type SimulatorRepository } from "../src/cricket/simulator.js";

function prismaError(message: string, code = "P2003") {
  return Object.assign(new Error(message), {
    name: "PrismaClientKnownRequestError", code,
    meta: { modelName: "Ball", target: ["batterId"], constraint: "Ball_batterId_fkey", database_error: "private metadata must be discarded" },
  });
}

function activeMatch(): SimulatorMatch {
  return {
    id: "krikbuzz-demo-t20", source: "SIMULATED", format: "T20", status: "LIVE", teamAId: "india", teamBId: "australia",
    tossWinnerTeamId: null, tossDecision: null,
    innings: [{ id: "innings-2", inningsNumber: 2, battingTeamId: "australia", bowlingTeamId: "india", status: "IN_PROGRESS", oversLimit: 20, targetRuns: 226, balls: [] }],
  };
}

const baseRepository = (): SimulatorRepository => ({
  loadMatch: async () => activeMatch(), createInnings: async () => { throw new Error("unexpected innings creation"); },
  loadLineup: async (teamId) => teamId === "australia" ? ["bat-1", "bat-2"] : ["bowl-1", "bowl-2"], persist: async () => undefined,
});

describe("simulator diagnostic sanitization", () => {
  it("logs Prisma code, a sanitized message, allowlisted metadata and stage only", () => {
    const raw = prismaError("database failed at postgresql://demo:db-password@host/db?token=secret-token api_key=private-key");
    const details = simulatorErrorDetails(new SimulatorStageError("delivery-persistence-transaction", raw));
    assert.equal(details.stage, "delivery-persistence-transaction");
    assert.equal(details.name, "PrismaClientKnownRequestError");
    assert.equal(details.code, "P2003");
    assert.deepEqual(details.meta, { modelName: "Ball", target: ["batterId"], constraint: "Ball_batterId_fkey" });
    const serialized = JSON.stringify(details);
    for (const secret of ["db-password", "secret-token", "private-key", "private metadata"]) assert.equal(serialized.includes(secret), false);
    assert.match(String(details.message), /\[REDACTED_URL\]/);
  });

  it("identifies failures at match, lineup and persistence boundaries", async () => {
    const cases: Array<{ stage: SimulatorFailureStage; repository: SimulatorRepository }> = [
      { stage: "match-loading", repository: { ...baseRepository(), loadMatch: async () => { throw prismaError("match query failed"); } } },
      { stage: "lineup-loading", repository: { ...baseRepository(), loadLineup: async () => { throw prismaError("lineup query failed"); } } },
      { stage: "delivery-persistence-transaction", repository: { ...baseRepository(), persist: async () => { throw prismaError("ball insert failed"); } } },
    ];
    for (const testCase of cases) {
      await assert.rejects(runSimulatorStep(testCase.repository, "krikbuzz-demo-t20", () => 0.5), (error: unknown) => {
        assert.ok(error instanceof SimulatorStageError);
        assert.equal(error.stage, testCase.stage);
        return true;
      });
    }
  });

  it("logs lease-renewal stage and keeps the lifecycle scheduled for recovery", async () => {
    let timerCallback: (() => void) | undefined; let claims = 0; const logs: Array<{ event: string; details?: Record<string, unknown> }> = [];
    const deps: DemoLifecycleDeps = {
      probe: async () => undefined,
      claim: async () => { claims++; if (claims > 1) throw prismaError("lease renewal failed"); return true; },
      release: async () => undefined, step: async () => ({ status: "DELIVERY" }),
      timer: { set: (callback) => { timerCallback = callback; return callback; }, clear: () => { timerCallback = undefined; } },
      log: (event, details) => logs.push({ event, details }), delayMs: 10, ownerId: "owner",
    };
    const lifecycle = new DemoSimulatorLifecycle(deps);
    assert.equal(await lifecycle.start(), true);
    timerCallback?.();
    for (let attempt = 0; attempt < 20 && lifecycle.isRunning; attempt++) await new Promise((resolve) => setTimeout(resolve, 0));
    const failed = logs.find((entry) => entry.event === "demo-simulator-tick-failed");
    assert.ok(failed);
    assert.equal((failed.details?.error as { stage?: string }).stage, "lease-renewal");
    assert.equal(lifecycle.isRunning, true);
    assert.equal(typeof timerCallback, "function");
    assert.equal(logs.some((entry) => entry.event === "demo-simulator-stopped" && entry.details?.reason === "error"), false);
    await lifecycle.stop();
  });
});
