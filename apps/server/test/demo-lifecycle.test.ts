import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DemoSimulatorLifecycle, type DemoLifecycleDeps } from "../src/cricket/demo-lifecycle.js";
import { DEMO_MATCH_ID, ensureDemoMatch, seedCricketCatalogue } from "../src/cricket/demo-seed.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";

function timerFake() {
  let callback: (() => void) | undefined;
  return { timer: { set(fn: () => void) { callback = fn; return fn; }, clear() { callback = undefined; } }, fire() { callback?.(); callback = undefined; }, get scheduled() { return !!callback; } };
}
function lifecycle(overrides: Partial<DemoLifecycleDeps> = {}) {
  const clock = timerFake(); const calls: string[] = [];
  const deps: DemoLifecycleDeps = {
    probe: async () => { calls.push("probe"); }, claim: async () => { calls.push("claim"); return true; },
    release: async () => { calls.push("release"); }, step: async () => { calls.push("step"); return { status: "DELIVERY" }; },
    timer: clock.timer, log: () => undefined, delayMs: 10, ownerId: "owner", ...overrides,
  };
  return { manager: new DemoSimulatorLifecycle(deps), clock, calls };
}
function seedDb() {
  const countries = new Map<string, any>(); const teams = new Map<string, any>(); const players = new Map<string, any>();
  let foundMatch: any = null; let matchCreates = 0; let firstInnings: any;
  const db: any = {
    country: { async upsert({ where, create, update }: any) { const found = [...countries.values()].find((item) => item.code === where.code); const row = found ? { ...found, ...update } : create; countries.set(row.id, row); return row; } },
    team: {
      async findFirst({ where }: any) { return [...teams.values()].find((item) => item.countryId === where.countryId && item.name === where.name) ?? null; },
      async create({ data }: any) { teams.set(data.id, data); return data; },
      async update({ where, data }: any) { const row = { ...teams.get(where.id), ...data }; teams.set(where.id, row); return row; },
    },
    player: { async upsert({ where, create, update }: any) { const row = players.has(where.id) ? { ...players.get(where.id), ...update } : create; players.set(where.id, row); return row; } },
    match: {
      async findUnique() { return foundMatch; },
      async create({ data }: any) { matchCreates += 1; foundMatch = { ...data, innings: [] }; return data; },
    },
    async $transaction(fn: (tx: any) => Promise<unknown>) { return fn({ match: db.match, innings: { async create({ data }: any) { firstInnings = data; return data; } } }); },
  };
  return { db: db as PrismaClient, countries, teams, players, get matchCreates() { return matchCreates; }, get firstInnings() { return firstInnings; } };
}

describe("demo match setup and lifecycle", () => {
  it("idempotently seeds four countries, four teams and 44 players", async () => {
    const store = seedDb(); await seedCricketCatalogue(store.db); await seedCricketCatalogue(store.db);
    assert.equal(store.countries.size, 4); assert.equal(store.teams.size, 4); assert.equal(store.players.size, 44);
    assert.ok([...store.teams.values()].every((team) => team.kind === "NATIONAL"));
    assert.equal(store.players.get("player-ind-06").role, "WICKET_KEEPER");
  });
  it("creates the demo with India batting first and reuses it", async () => {
    const store = seedDb(); const created = await ensureDemoMatch(store.db);
    assert.equal(created.created, true); assert.equal(created.match.id, DEMO_MATCH_ID);
    assert.equal(created.match.source, "SIMULATED"); assert.equal(created.match.status, "LIVE");
    assert.equal(created.match.venue, "Krikbuzz Demo Oval (Fictional)");
    assert.equal(store.firstInnings.battingTeamId, "team-ind"); assert.equal(store.firstInnings.bowlingTeamId, "team-aus");
    assert.equal(store.firstInnings.oversLimit, 20); assert.equal(store.firstInnings.status, "NOT_STARTED");
    assert.equal((await ensureDemoMatch(store.db)).created, false); assert.equal(store.matchCreates, 1);
  });
  it("starts once and stops/relinquishes ownership on completion", async () => {
    const setup = lifecycle({ step: async () => ({ status: "COMPLETED" }) });
    assert.equal(await setup.manager.start(), true); assert.equal(await setup.manager.start(), false);
    setup.clock.fire(); await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(setup.manager.isRunning, false); assert.equal(setup.calls.filter((x) => x === "release").length, 1);
    assert.equal(setup.clock.scheduled, false);
  });
  it("coalesces concurrent start attempts into one owner and one scheduled loop", async () => {
    const setup = lifecycle({ probe: async () => { await new Promise((resolve) => setTimeout(resolve, 5)); } });
    const started = await Promise.all([setup.manager.start(), setup.manager.start()]);
    assert.deepEqual(started.sort(), [false, true]);
    assert.equal(setup.calls.filter((call) => call === "claim").length, 1);
    assert.equal(setup.clock.scheduled, true);
    await setup.manager.stop();
  });
  it("does not claim or schedule when the database is unavailable", async () => {
    const setup = lifecycle({ probe: async () => { throw new Error("redacted"); } });
    assert.equal(await setup.manager.start(), false); assert.equal(setup.manager.isRunning, false);
    assert.equal(setup.calls.includes("claim"), false); assert.equal(setup.clock.scheduled, false);
  });
  it("gracefully stops and releases the database lease", async () => {
    const setup = lifecycle(); assert.equal(await setup.manager.start(), true); await setup.manager.stop();
    assert.equal(setup.manager.isRunning, false); assert.equal(setup.clock.scheduled, false); assert.equal(setup.calls.at(-1), "release");
  });
  it("refuses duplicate ownership held by another server", async () => {
    const setup = lifecycle({ claim: async () => false }); assert.equal(await setup.manager.start(), false);
    assert.equal(setup.manager.isRunning, false); assert.equal(setup.clock.scheduled, false);
  });
});
