import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import { createDiscoveryRouter } from "../src/routes/discovery.js";
import { PrismaDiscoveryRepository } from "../src/discovery/repository.js";

async function testServer(repository: unknown) {
  const app = express();
  app.use("/api", createDiscoveryRouter(repository as never));
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return { request: (path: string) => fetch(`http://127.0.0.1:${address.port}${path}`), close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("discovery read APIs", () => {
  it("validates search and pagination before querying the series repository", async () => {
    let input: unknown;
    const server = await testServer({ listSeries: async (value: unknown) => { input = value; return { items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 }; } });
    try {
      const response = await server.request("/api/series?q=%20Championship%20&format=T20&page=1&pageSize=20");
      assert.equal(response.status, 200);
      assert.deepEqual(input, { q: "Championship", format: "T20", page: 1, pageSize: 20 });
    } finally { await server.close(); }
  });

  it("rejects invalid pagination and enum filters with 400", async () => {
    const server = await testServer({ listPlayers: async () => { throw new Error("repository must not be called"); } });
    try {
      const response = await server.request("/api/players?page=0&role=COACH");
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: { code: "INVALID_QUERY", message: "Invalid player search or pagination parameters" } });
    } finally { await server.close(); }
  });

  it("returns detail resources or consistent resource-specific 404 errors", async () => {
    const server = await testServer({ getTeam: async () => null, getPlayer: async () => ({ player: { id: "p1" } }), getSeries: async () => null });
    try {
      const [team, player, series] = await Promise.all([server.request("/api/teams/missing"), server.request("/api/players/p1"), server.request("/api/series/missing")]);
      assert.equal(team.status, 404);
      assert.deepEqual(await team.json(), { error: { code: "TEAM_NOT_FOUND", message: "Team not found" } });
      assert.equal(player.status, 200);
      assert.equal(series.status, 404);
    } finally { await server.close(); }
  });
});

describe("discovery repository reads", () => {
  it("derives series formats and participants through bounded batched lookups", async () => {
    const calls: string[] = [];
    const repository = new PrismaDiscoveryRepository({
      series: {
        findUnique: async () => ({ id: "s1", name: "Series One", season: null, country: null, startsAt: null, endsAt: null }),
        count: async () => 1,
        findMany: async () => [],
      },
      match: {
        count: async () => 2,
        findMany: async (args: { select?: unknown; include?: unknown }) => {
          if (args.select) return [{ format: "T20" }, { format: "ODI" }];
          return [{ id: "m1", teamAId: "a", teamBId: "b", teamA: { id: "a", name: "A" }, teamB: { id: "b", name: "B" }, winnerTeam: null, format: "T20", source: "OFFICIAL", status: "COMPLETED", scheduledStartAt: null, resultSummary: "A won", series: null }];
        },
        groupBy: async (args: { by: string[] }) => args.by[0] === "teamAId" ? [{ teamAId: "a" }] : [{ teamBId: "b" }],
      },
      team: { findMany: async (args: { where: { id: { in: string[] } } }) => { calls.push(args.where.id.in.join(",")); return args.where.id.in.map((id) => ({ id, name: id.toUpperCase(), shortName: id.toUpperCase(), kind: null, country: null })); } },
    } as never);
    const result = await repository.getSeries("s1", 1, 20);
    assert.deepEqual(result?.series.formats, ["ODI", "T20"]);
    assert.deepEqual(result?.series.participatingTeams.map((team) => team.id), ["a", "b"]);
    assert.deepEqual(calls, ["a,b"]);
  });

  it("returns team history and all series participation with a fixed query count", async () => {
    const at = new Date("2026-12-23T12:00:00Z");
    let groupQueries = 0;
    const match = { id: "m1", updatedAt: at, teamA: { id: "a", name: "A", shortName: "A", kind: "NATIONAL", country: null }, teamB: { id: "b", name: "B", shortName: "B", kind: null, country: null }, winnerTeam: null, format: "T20", source: "OFFICIAL", status: "COMPLETED", scheduledStartAt: at, resultSummary: "A won", series: null };
    const repository = new PrismaDiscoveryRepository({
      team: { findUnique: async () => ({ id: "a", name: "A", shortName: "A", kind: "NATIONAL", country: null, players: [], teamAMatches: [match], teamBMatches: [] }) },
      match: { groupBy: async () => { groupQueries += 1; return [{ seriesId: "s1" }]; } },
      series: { findMany: async () => [{ id: "s1", name: "Series One", season: "2026" }] },
    } as never);
    const result = await repository.getTeam("a");
    assert.equal(result?.team.matches.length, 1);
    assert.equal(result?.team.series[0]?.id, "s1");
    assert.equal(groupQueries, 1);
  });
});
