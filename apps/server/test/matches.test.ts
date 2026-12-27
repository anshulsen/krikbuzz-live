import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import { SignJWT } from "jose";
import { DEMO_MATCH_ALIAS, canonicalMatchId, PrismaMatchData, type MatchEventSource } from "../src/realtime/match-data.js";
import { createMatchesRouter } from "../src/routes/matches.js";

async function testServer(data: object) {
  const app = express();
  app.use("/api/matches", createMatchesRouter(data as never));
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return {
    request: (path: string) => fetch(`http://127.0.0.1:${address.port}${path}`),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const authSecret = "competition-test-secret-with-more-than-32-characters";
async function authToken(role: "FAN" | "ADMIN") {
  const issuedAt = Math.floor(Date.now() / 1000);
  return new SignJWT({
    role,
    sub: `${role.toLowerCase()}-user`,
    iss: "krikbuzz-live",
    aud: "krikbuzz-live-api",
    iat: issuedAt,
    exp: issuedAt + 3600,
  }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(authSecret));
}

describe("match collection API", () => {
  it("keeps manual simulation ADMIN-only and advances only through the active lifecycle", async () => {
    let simulatedId = "";
    const server = await (async () => {
      const app = express();
      app.use("/api/matches", createMatchesRouter({
        matchExists: async () => true, highWater: async () => 0, readPage: async () => [], readAllAfter: async () => [], list: async () => [],
        snapshot: async (id: string) => ({ match: { id, source: "SIMULATED", format: "T20" }, innings: [], result: null }),
        resolveMatchId: async () => "krikbuzz-demo-c-active",
      } as never, { jwtSecret: authSecret, simulateOnce: async (id) => { simulatedId = id; return true; } }));
      const instance = createServer(app); await new Promise<void>((resolve) => instance.listen(0, "127.0.0.1", resolve));
      const address = instance.address() as { port: number };
      return { request: (token?: string) => fetch(`http://127.0.0.1:${address.port}/api/matches/demo/simulate`, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} }), close: () => new Promise<void>((resolve) => instance.close(() => resolve())) };
    })();
    try {
      assert.equal((await server.request()).status, 401);
      assert.equal((await server.request(await authToken("FAN"))).status, 403);
      const response = await server.request(await authToken("ADMIN"));
      assert.equal(response.status, 202);
      assert.equal(simulatedId, "krikbuzz-demo-c-active");
    } finally { await server.close(); }
  });

  it("returns persisted match summaries with source, innings scores, and result context", async () => {
    const listed = [{
      id: "fixture-live",
      source: "OFFICIAL",
      format: "T20",
      status: "LIVE",
      teamA: { id: "a", name: "Team A", shortName: "A" },
      teamB: { id: "b", name: "Team B", shortName: "B" },
      venue: "Ground",
      scheduledStartAt: null,
      currentInningsNumber: 1,
      latestBallSeq: 18,
      innings: [{ inningsNumber: 1, battingTeam: { id: "a", name: "Team A", shortName: "A" }, bowlingTeam: { id: "b", name: "Team B", shortName: "B" }, score: { totalRuns: 18, wickets: 1, overs: "2.4" } }],
      resultType: null,
      winnerTeam: null,
      resultSummary: null,
      result: null,
    }, {
      id: "krikbuzz-demo-t20",
      source: "SIMULATED",
      format: "T20",
      status: "LIVE",
      teamA: { id: "team-ind", name: "India", shortName: "IND" },
      teamB: { id: "team-aus", name: "Australia", shortName: "AUS" },
      venue: "Krikbuzz Demo Oval (Fictional)",
      scheduledStartAt: null,
      currentInningsNumber: 1,
      latestBallSeq: 0,
      innings: [],
      resultType: null,
      winnerTeam: null,
      resultSummary: "Simulated demo fixture; not an official cricket score.",
      result: null,
    }];
    const server = await testServer({
      matchExists: async () => true,
      highWater: async () => 0,
      readPage: async () => [],
      readAllAfter: async () => [],
      snapshot: async () => null,
      list: async () => listed,
      canonicalMatchId,
    } as MatchEventSource & { readAllAfter: () => Promise<never[]>; snapshot: () => Promise<null>; list: () => Promise<unknown[]> });
    try {
      const response = await server.request("/api/matches");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { matches: listed });
    } finally { await server.close(); }
  });

  it("returns a safe server error if persisted match listing fails", async () => {
    const server = await testServer({
      matchExists: async () => true,
      highWater: async () => 0,
      readPage: async () => [],
      readAllAfter: async () => [],
      snapshot: async () => null,
      list: async () => { throw new Error("private database detail"); },
      canonicalMatchId,
    } as MatchEventSource & { readAllAfter: () => Promise<never[]>; snapshot: () => Promise<null>; list: () => Promise<unknown[]> });
    try {
      const response = await server.request("/api/matches");
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: { code: "INTERNAL_ERROR", message: "Could not load matches" } });
    } finally { await server.close(); }
  });

  it("keeps the persisted demo ID canonical while resolving the brief's demo alias", () => {
    assert.equal(canonicalMatchId(DEMO_MATCH_ALIAS), "krikbuzz-demo-t20");
    assert.equal(canonicalMatchId("krikbuzz-demo-t20"), "krikbuzz-demo-t20");
    assert.equal(canonicalMatchId("other-match"), "other-match");
  });
  it("uses the active cycle's carried sequence floor for a fresh empty-cycle replay", async () => {
    const db = {
      match: {
        findFirst: async () => ({ id: "krikbuzz-demo-c-active" }),
        findUnique: async () => ({ nextBallSeq: 101 }),
        findMany: async () => [{ id: "krikbuzz-demo-c-old" }, { id: "krikbuzz-demo-c-active" }],
      },
      ball: {
        aggregate: async ({ where }: { where: { matchId: string | { in: string[] } } }) => ({
          _min: { seq: typeof where.matchId === "string" ? null : 1 },
        }),
      },
    } as never;
    const data = new PrismaMatchData(db);
    assert.equal(await data.sequenceFloor("demo", 0), 101);
    assert.equal(await data.sequenceFloor("demo", 12), 1);
  });

  it("resolves the stable demo alias to the active generated cycle", async () => {
    const db = { match: { findFirst: async () => ({ id: "krikbuzz-demo-c-0123456789abcd" }) } } as never;
    const data = new PrismaMatchData(db);
    assert.equal(await data.resolveMatchId("demo"), "krikbuzz-demo-c-0123456789abcd");
    assert.equal(await data.resolveMatchId("other-match"), "other-match");
  });

  it("omits historical demo cycles and bounds completed match history", async () => {
    const queries: Array<Record<string, unknown>> = [];
    const db = {
      match: {
        findFirst: async () => ({ id: "krikbuzz-demo-c-active" }),
        findUnique: async () => null,
        findMany: async (args: Record<string, unknown>) => { queries.push(args); return []; },
      },
    } as never;
    await new PrismaMatchData(db).list();
    assert.equal(queries.length, 2);
    for (const query of queries) {
      assert.deepEqual((query.where as { NOT: unknown[] }).NOT, [
        { id: "krikbuzz-demo-t20" },
        { id: { startsWith: "krikbuzz-demo-c-" } },
      ]);
    }
    assert.deepEqual((queries[0].where as { status: unknown }).status, { in: ["LIVE", "SCHEDULED"] });
    assert.deepEqual((queries[1].where as { status: unknown }).status, { in: ["COMPLETED", "ABANDONED"] });
    assert.equal(queries[1].take, 10);
  });

  it("includes the active demo in the public list using the stable demo ID", async () => {
    const activeDemoId = "krikbuzz-demo-c-active";
    const activeDemo = {
      id: activeDemoId, source: "SIMULATED", format: "T20", status: "LIVE",
      teamAId: "team-ind", teamBId: "team-aus", nextBallSeq: 1,
      teamA: { id: "team-ind", name: "India", shortName: "IND", country: null },
      teamB: { id: "team-aus", name: "Australia", shortName: "AUS", country: null },
      winnerTeam: null, innings: [], venue: "Krikbuzz Demo Oval (Fictional)",
      scheduledStartAt: null, currentInningsNumber: 1, resultType: null, resultSummary: "Simulated demo fixture; not an official cricket score.",
    };
    const db = { match: {
      findFirst: async () => ({ id: activeDemoId }),
      findUnique: async ({ where }: { where: { id: string } }) => where.id === activeDemoId ? activeDemo : null,
      findMany: async () => [],
    } } as never;
    const server = await testServer(new PrismaMatchData(db));
    try {
      const response = await server.request("/api/matches");
      assert.equal(response.status, 200);
      const payload = await response.json() as { matches: Array<{ id: string; source: string; status: string }> };
      assert.deepEqual(payload.matches.map(({ id, source, status }) => ({ id, source, status })), [
        { id: "demo", source: "SIMULATED", status: "LIVE" },
      ]);
    } finally { await server.close(); }
  });

  it("resolves the demo alias for match detail without changing the stored ID", async () => {
    let requestedId: string | undefined;
    const server = await testServer({
      matchExists: async () => true,
      highWater: async () => 0,
      readPage: async () => [],
      readAllAfter: async () => [],
      snapshot: async (id: string) => { requestedId = id; return { match: { id }, innings: [], result: null }; },
      list: async () => [],
      canonicalMatchId,
    } as MatchEventSource & { readAllAfter: () => Promise<never[]>; snapshot: (id: string) => Promise<unknown>; list: () => Promise<unknown[]> });
    try {
      const response = await server.request("/api/matches/demo");
      assert.equal(response.status, 200);
      assert.equal(requestedId, "krikbuzz-demo-t20");
      assert.deepEqual(await response.json(), { match: { id: "krikbuzz-demo-t20" }, innings: [], result: null });
    } finally { await server.close(); }
  });

  it("resolves ball history through the current live demo cycle", async () => {
    let requestedId: string | undefined;
    const server = await testServer({
      matchExists: async (id: string) => id === "demo",
      resolveMatchId: async () => "krikbuzz-demo-t20-c-cycle01",
      readAllAfter: async (id: string) => { requestedId = id; return []; },
      snapshot: async () => null,
      list: async () => [],
    });
    try {
      const response = await server.request("/api/matches/demo/balls?since=12");
      assert.equal(response.status, 200);
      assert.equal(requestedId, "krikbuzz-demo-t20-c-cycle01");
    } finally { await server.close(); }
  });

});
