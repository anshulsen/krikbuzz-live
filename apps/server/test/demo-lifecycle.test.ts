import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DemoSimulatorLifecycle, type DemoLifecycleDeps } from "../src/cricket/demo-lifecycle.js";
import { DEMO_CYCLE_ID_PREFIX, DEMO_MATCH_ID, ensureDemoMatch, seedCricketCatalogue } from "../src/cricket/demo-seed.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";

function timerFake() {
  let callback: (() => void) | undefined;
  let delayMs = 0;
  return {
    timer: { set(fn: () => void, delay: number) { callback = fn; delayMs = delay; return fn; }, clear() { callback = undefined; } },
    fire() { const fn = callback; callback = undefined; fn?.(); },
    get scheduled() { return !!callback; }, get delayMs() { return delayMs; },
  };
}
function lifecycle(overrides: Partial<DemoLifecycleDeps> = {}) {
  const clock = timerFake(); const calls: string[] = []; const claimIds: string[] = [];
  const deps: DemoLifecycleDeps = {
    probe: async () => { calls.push("probe"); },
    claim: async (matchId) => { calls.push("claim"); claimIds.push(matchId); return true; },
    release: async () => { calls.push("release"); },
    step: async () => { calls.push("step"); return { status: "DELIVERY" }; },
    timer: clock.timer, log: () => undefined, delayMs: 10, ownerId: "owner", ...overrides,
  };
  return { manager: new DemoSimulatorLifecycle(deps), clock, calls, claimIds };
}
function seedDb() {
  const countries = new Map<string, any>(); const teams = new Map<string, any>(); const players = new Map<string, any>(); const matches = new Map<string, any>();
  let matchCreates = 0; let firstInnings: any;
  const advisoryLockSql: string[] = [];
  let transactionTail = Promise.resolve();
  const db: any = {
    country: { async upsert({ where, create, update }: any) { const found = [...countries.values()].find((item) => item.code === where.code); const row = found ? { ...found, ...update } : create; countries.set(row.id, row); return row; } },
    team: {
      async findFirst({ where }: any) { return [...teams.values()].find((item) => item.countryId === where.countryId && item.name === where.name) ?? null; },
      async create({ data }: any) { teams.set(data.id, data); return data; },
      async update({ where, data }: any) { const row = { ...teams.get(where.id), ...data }; teams.set(where.id, row); return row; },
    },
    player: { async upsert({ where, create, update }: any) { const row = players.has(where.id) ? { ...players.get(where.id), ...update } : create; players.set(row.id ?? where.id, row); return row; } },
    match: {
      async findUnique({ where }: any) { return matches.get(where.id) ?? null; },
      async findFirst({ where, select }: any) {
        const rows = [...matches.values()].filter((row) => (!where.id?.startsWith || row.id.startsWith(where.id.startsWith)) && (!where.status || row.status === where.status));
        const row = rows.sort((a, b) => (b.createdAt?.getTime?.() ?? 0) - (a.createdAt?.getTime?.() ?? 0))[0] ?? null;
        return row && select ? { id: row.id, nextBallSeq: row.nextBallSeq } : row;
      },
      async findMany({ where }: any) { return [...matches.values()].filter((row) => row.id.startsWith(where.id.startsWith)).map((row) => ({ id: row.id, nextBallSeq: row.nextBallSeq })); },
      async create({ data }: any) {
        matchCreates += 1;
        const row = { ...data, nextBallSeq: data.nextBallSeq ?? 1, createdAt: new Date(matchCreates), innings: [] };
        matches.set(row.id, row); return row;
      },
      async update({ where, data }: any) { const row = { ...matches.get(where.id), ...data }; matches.set(where.id, row); return row; },
    },
    async $transaction(fn: (tx: any) => Promise<unknown>) {
      const previous = transactionTail;
      let unlock!: () => void;
      transactionTail = new Promise<void>((resolve) => { unlock = resolve; });
      await previous;
      try { return await fn({
        $executeRaw: async (query: TemplateStringsArray) => {
          const sql = query.join("");
          if (sql.includes("pg_advisory_xact_lock")) advisoryLockSql.push(sql);
          return 0;
        },
        $queryRaw: async (query: TemplateStringsArray) => {
          if (query.join("").includes("pg_advisory_xact_lock")) throw new Error("Failed to deserialize column of type void");
          return [];
        },
        match: db.match,
        ball: { async aggregate({ where }: any) { const ids = where.matchId.in ?? [where.matchId]; return { _max: { seq: Math.max(0, ...ids.map((id: string) => matches.get(id)?.ballMaxSeq ?? 0)) || null } }; } },
        innings: { async create({ data }: any) {
          firstInnings = data;
          const row = { id: `innings-${data.matchId}`, ...data };
          matches.get(data.matchId)?.innings.push(row);
          return row;
        } },
      }); } finally { unlock(); }
    },
  };
  return { db: db as PrismaClient, countries, teams, players, matches, advisoryLockSql, get matchCreates() { return matchCreates; }, get firstInnings() { return firstInnings; } };
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("demo match setup and lifecycle", () => {
  it("idempotently seeds four countries, four teams and 44 players", async () => {
    const store = seedDb(); await seedCricketCatalogue(store.db); await seedCricketCatalogue(store.db);
    assert.equal(store.countries.size, 4); assert.equal(store.teams.size, 4); assert.equal(store.players.size, 44);
    assert.ok([...store.teams.values()].every((team) => team.kind === "NATIONAL"));
    assert.equal(store.players.get("player-ind-06").role, "WICKET_KEEPER");
  });
  it("executes the void-returning advisory lock as a command and keeps initialization idempotent", async () => {
    const store = seedDb();
    const first = await ensureDemoMatch(store.db);
    const second = await ensureDemoMatch(store.db);
    const expectedSql = "SELECT pg_advisory_xact_lock(hashtext('krikbuzz-demo-t20-cycle'))";

    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.deepEqual(store.advisoryLockSql, [expectedSql, expectedSql]);
    assert.equal(store.matchCreates, 2);
  });

  it("creates the public demo match with the existing T20 setup and reuses it", async () => {
    const store = seedDb(); const created = await ensureDemoMatch(store.db);
    assert.equal(created.created, true); assert.equal(created.match.id, DEMO_MATCH_ID);
    assert.equal(created.match.source, "SIMULATED"); assert.equal(created.match.status, "LIVE");
    assert.equal(created.match.venue, "Krikbuzz Demo Oval (Fictional)");
    assert.equal(created.match.innings[0].battingTeamId, "team-ind"); assert.equal(created.match.innings[0].bowlingTeamId, "team-aus");
    assert.equal(created.match.innings[0].oversLimit, 20); assert.equal(created.match.innings[0].status, "NOT_STARTED");
    const next = [...store.matches.values()].find((match) => match.id !== created.match.id);
    assert.equal(next?.status, "SCHEDULED"); assert.equal(next?.innings[0].inningsNumber, 1);
    assert.equal((await ensureDemoMatch(store.db)).created, false); assert.equal(store.matchCreates, 2);
  });
  it("creates and then reuses a new retained cycle after completion with increasing sequence", async () => {
    const store = seedDb();
    const first = await ensureDemoMatch(store.db);
    store.matches.get(first.match.id).status = "COMPLETED";
    store.matches.get(first.match.id).nextBallSeq = 161;
    const next = await ensureDemoMatch(store.db);
    assert.notEqual(next.match.id, first.match.id);
    assert.ok(next.match.id.startsWith(DEMO_CYCLE_ID_PREFIX));
    assert.ok(next.match.id.length <= 30);
    assert.equal(next.match.source, "SIMULATED"); assert.equal(next.match.status, "LIVE");
    assert.equal(next.match.nextBallSeq, 161);
    assert.equal(next.match.innings[0].inningsNumber, 1);
    assert.equal((await ensureDemoMatch(store.db)).match.id, next.match.id);
    assert.equal(store.matches.has(first.match.id), true);
    store.matches.get(next.match.id).status = "COMPLETED";
    store.matches.get(next.match.id).nextBallSeq = 165;
    store.matches.get(next.match.id).ballMaxSeq = 170;
    const third = await ensureDemoMatch(store.db);
    assert.notEqual(third.match.id, next.match.id);
    assert.equal(third.match.nextBallSeq, 171);
    assert.equal(store.matchCreates, 4);
  });
  it("creates only one cycle when two server startups race", async () => {
    const store = seedDb();
    const completed = await ensureDemoMatch(store.db);
    store.matches.get(completed.match.id).status = "COMPLETED";
    const cycles = await Promise.all([ensureDemoMatch(store.db), ensureDemoMatch(store.db)]);
    assert.equal(cycles[0].match.id, cycles[1].match.id);
    assert.ok(cycles.every((cycle) => !cycle.created));
    assert.equal(store.matchCreates, 3);
  });
  it("stops a lifecycle without a rollover provider when a match completes", async () => {
    const setup = lifecycle({ step: async () => ({ status: "COMPLETED" }) });
    assert.equal(await setup.manager.start(), true); assert.equal(await setup.manager.start(), false);
    setup.clock.fire(); await flush();
    assert.equal(setup.manager.isRunning, false); assert.equal(setup.calls.filter((x) => x === "release").length, 1);
    assert.equal(setup.clock.scheduled, false);
  });
  it("starts the next cycle automatically while retaining one coordinator lease", async () => {
    const seen: string[] = [];
    const setup = lifecycle({
      step: async (matchId) => { seen.push(matchId); return seen.length === 1 ? { status: "COMPLETED" } : { status: "DELIVERY" }; },
      nextCycle: async () => "cycle-next", delayMs: 10_000,
    });
    assert.equal(await setup.manager.start("cycle-current", DEMO_MATCH_ID), true);
    assert.equal(setup.clock.delayMs, 3_000);
    setup.clock.fire(); await flush();
    assert.deepEqual(seen, ["cycle-current"]); assert.equal(setup.clock.scheduled, true);
    setup.clock.fire(); await flush();
    assert.deepEqual(seen, ["cycle-current", "cycle-next"]);
    assert.ok(setup.claimIds.every((id) => id === DEMO_MATCH_ID));
    assert.equal(setup.manager.isRunning, true);
    await setup.manager.stop();
  });
  it("allows one admin-triggered tick only for the owned active cycle", async () => {
    const seen: string[] = [];
    const setup = lifecycle({ step: async (matchId) => { seen.push(matchId); return { status: "DELIVERY" }; } });
    assert.equal(await setup.manager.start("cycle-current", DEMO_MATCH_ID), true);
    assert.equal(await setup.manager.simulateOnce("other-cycle"), false);
    assert.equal(await setup.manager.simulateOnce("cycle-current"), true);
    assert.deepEqual(seen, ["cycle-current"]);
    assert.equal(setup.manager.isRunning, true);
    assert.equal(setup.clock.scheduled, true);
    await setup.manager.stop();
  });
  it("retries a temporary tick error without releasing ownership", async () => {
    let attempts = 0;
    const setup = lifecycle({ step: async () => { attempts += 1; if (attempts === 1) throw new Error("temporary database outage"); return { status: "DELIVERY" }; } });
    await setup.manager.start(); setup.clock.fire(); await flush();
    assert.equal(setup.manager.isRunning, true); assert.equal(setup.clock.scheduled, true);
    assert.equal(setup.calls.includes("release"), false);
    setup.clock.fire(); await flush();
    assert.equal(attempts, 2); assert.equal(setup.clock.scheduled, true);
    await setup.manager.stop();
  });
  it("coalesces concurrent starts into one owner and one scheduled loop", async () => {
    const setup = lifecycle({ probe: async () => { await new Promise((resolve) => setTimeout(resolve, 5)); } });
    const started = await Promise.all([setup.manager.start(), setup.manager.start()]);
    assert.deepEqual(started.sort(), [false, true]);
    assert.equal(setup.calls.filter((call) => call === "claim").length, 1); assert.equal(setup.clock.scheduled, true);
    await setup.manager.stop();
  });
  it("retries startup after a temporary database failure", async () => {
    let healthy = false;
    const setup = lifecycle({ probe: async () => { if (!healthy) throw new Error("database unavailable"); } });
    assert.equal(await setup.manager.start(), false); assert.equal(setup.clock.scheduled, true);
    healthy = true; setup.clock.fire(); await flush();
    assert.equal(setup.manager.isRunning, true); await setup.manager.stop();
  });
  it("gracefully stops and releases the coordinator lease", async () => {
    const setup = lifecycle(); assert.equal(await setup.manager.start("cycle-current", DEMO_MATCH_ID), true); await setup.manager.stop();
    assert.equal(setup.manager.isRunning, false); assert.equal(setup.clock.scheduled, false);
    assert.equal(setup.calls.at(-1), "release"); assert.equal(setup.claimIds[0], DEMO_MATCH_ID);
  });
  it("prevents a second instance from claiming the coordinator lease and retries safely", async () => {
    const setup = lifecycle({ claim: async () => false }); assert.equal(await setup.manager.start("cycle-a", DEMO_MATCH_ID), false);
    assert.equal(setup.manager.isRunning, false); assert.equal(setup.clock.scheduled, true);
    await setup.manager.stop();
  });
});
