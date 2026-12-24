import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import WebSocket from "ws";
import { persistDelivery } from "../src/cricket/persistence.js";
import { DemoSimulatorLifecycle, type DemoLifecycleDeps } from "../src/cricket/demo-lifecycle.js";
import type { DeliveryCommand } from "../src/cricket/types.js";
import { createMatchesRouter, parseSince } from "../src/routes/matches.js";
import type { CommittedBallEvent } from "../src/cricket/persistence.js";
import { readCompleteHistory, type MatchEventSource } from "../src/realtime/match-data.js";
import { MatchHub } from "../src/realtime/match-hub.js";
import { installMatchWebSocket } from "../src/realtime/websocket.js";
import type { LeaderboardUpdateEvent } from "../src/predictions/settlement.js";

function event(matchId: string, seq: number): CommittedBallEvent {
  return { type: "ball", matchId, seq, ball: { id: `b-${matchId}-${seq}`, matchId, seq, totalRuns: seq % 7, overIndex: 0, deliveryIndex: seq } };
}
class Source implements MatchEventSource {
  rows = new Map<string, CommittedBallEvent[]>();
  pageCalls = 0;
  gate?: () => Promise<void>;
  pageSize = Number.POSITIVE_INFINITY;
  exists = true;
  async matchExists() { return this.exists; }
  async highWater(matchId: string) { return Math.max(0, ...(this.rows.get(matchId) ?? []).map((row) => row.seq)); }
  async readPage(matchId: string, afterSeq: number, throughSeq: number, take: number) {
    this.pageCalls += 1;
    await this.gate?.();
    return (this.rows.get(matchId) ?? []).filter((row) => row.seq > afterSeq && row.seq <= throughSeq).slice(0, Math.min(take, this.pageSize));
  }
}
class FakeSocket {
  readyState = 1;
  bufferedAmount = 0;
  messages: string[] = [];
  closes: Array<{ code: number; reason: string }> = [];
  listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  send(data: string, callback?: (error?: Error) => void) { this.messages.push(data); callback?.(); }
  close(code = 1000, reason = "") { this.closes.push({ code, reason }); this.readyState = 3; this.emit("close"); }
  terminate() { this.readyState = 3; this.emit("close"); }
  on(name: string, callback: (...args: unknown[]) => void) { this.listeners.set(name, [...(this.listeners.get(name) ?? []), callback]); return this; }
  emit(name: string, ...args: unknown[]) { for (const listener of this.listeners.get(name) ?? []) listener(...args); }
  decoded() { return this.messages.map((text) => JSON.parse(text) as { type: string; seq?: number; code?: string }); }
}
function command(): DeliveryCommand {
  return { matchId: "m", inningsId: "i", overIndex: 0, deliveryIndex: 1, batterId: "a", nonStrikerId: "b", bowlerId: "c", batterRuns: 1, extraType: null, extraRuns: 0, totalRuns: 1, wicketType: null, dismissedPlayerId: null, fielderId: null, legalDelivery: true, correctionOfId: null, isVoided: false };
}

describe("match realtime hub", () => {
  it("fans one committed event out to multiple clients", async () => {
    const source = new Source(); const hub = new MatchHub(source); const a = new FakeSocket(); const b = new FakeSocket();
    await Promise.all([hub.subscribe(a as never, "m", 0), hub.subscribe(b as never, "m", 0)]);
    hub.publish(event("m", 1));
    assert.equal(a.decoded().at(-1)?.seq, 1); assert.equal(b.decoded().at(-1)?.seq, 1);
  });
  it("isolates subscribers by match", async () => {
    const hub = new MatchHub(new Source()); const a = new FakeSocket(); const b = new FakeSocket();
    await Promise.all([hub.subscribe(a as never, "a", 0), hub.subscribe(b as never, "b", 0)]);
    hub.publish(event("a", 1));
    assert.equal(a.decoded().length, 1); assert.equal(b.decoded().length, 0);
  });
  it("preserves ascending sequence when live publications arrive out of order", async () => {
    const hub = new MatchHub(new Source()); const socket = new FakeSocket(); await hub.subscribe(socket as never, "m", 0);
    hub.publish(event("m", 2)); hub.publish(event("m", 1));
    assert.deepEqual(socket.decoded().map((row) => row.seq), [1, 2]);
  });
  it("keeps leaderboard updates separate from ordered ball events", async () => {
    const hub = new MatchHub(new Source()); const socket = new FakeSocket(); await hub.subscribe(socket as never, "m", 0);
    const update: LeaderboardUpdateEvent = { type: "leaderboard_update", matchId: "m", inningsId: "i", overIndex: 0, actualRuns: 7, settledCount: 4 };
    hub.publish(event("m", 1)); hub.publish(update); hub.publish(event("m", 2));
    assert.deepEqual(socket.decoded().map((row) => row.type), ["ball", "leaderboard_update", "ball"]);
    assert.deepEqual(socket.decoded().filter((row) => row.type === "ball").map((row) => row.seq), [1, 2]);
  });
  it("keeps chat events match-scoped and separate from ball sequence ordering", async () => {
    const hub = new MatchHub(new Source()); const a = new FakeSocket(); const b = new FakeSocket();
    await Promise.all([hub.subscribe(a as never, "m", 0), hub.subscribe(b as never, "other", 0)]);
    hub.publish(event("m", 1));
    hub.publish({ type: "chat_message", matchId: "m", message: { id: "c1", user: { id: "u", displayName: "Fan" }, text: "Nice shot", createdAt: new Date() } });
    hub.publish(event("m", 2));
    assert.deepEqual(a.decoded().map((row) => row.type), ["ball", "chat_message", "ball"]);
    assert.deepEqual(a.decoded().filter((row) => row.type === "ball").map((row) => row.seq), [1, 2]);
    assert.equal(b.decoded().length, 0);
  });
  it("delivers commentary and correction notices through the auxiliary lane without changing ball replay sequence", async () => {
    const hub = new MatchHub(new Source()); const socket = new FakeSocket(); await hub.subscribe(socket as never, "m", 0);
    hub.publish(event("m", 1));
    hub.publish({ type: "ai_commentary", matchId: "m", commentary: { id: "c1", ballId: "b1", ballSeq: 1, text: "Four off the bat", source: "GEMINI", createdAt: new Date() } });
    hub.publish({ type: "ai_commentary_superseded", matchId: "m", commentaryId: "c1", ballId: "b1", ballSeq: 1 });
    hub.publish(event("m", 2));
    assert.deepEqual(socket.decoded().map((row) => row.type), ["ball", "ai_commentary", "ai_commentary_superseded", "ball"]);
    assert.deepEqual(socket.decoded().filter((row) => row.type === "ball").map((row) => row.seq), [1, 2]);
  });
  it("recovers every missed ball in sequence", async () => {
    const source = new Source(); source.rows.set("m", [event("m", 1), event("m", 2), event("m", 3)]);
    const socket = new FakeSocket(); await new MatchHub(source).subscribe(socket as never, "m", 0);
    assert.deepEqual(socket.decoded().map((row) => row.seq), [1, 2, 3]);
  });
  it("keeps a stable demo socket subscribed when ball and auxiliary events move to the next cycle", async () => {
    const source = new Source();
    source.rows.set("krikbuzz-demo-c-a", [event("krikbuzz-demo-c-a", 1)]);
    source.rows.set("krikbuzz-demo-c-b", []);
    const lineageSource: MatchEventSource = {
      matchExists: async () => true,
      resolveMatchId: async (id) => id === "demo" ? "krikbuzz-demo-c-a" : id,
      highWater: async (id) => id === "demo" ? 1 : source.highWater(id),
      sequenceFloor: async () => 1,
      readPage: async (id, after, through, take) => id === "demo"
        ? [...(source.rows.get("krikbuzz-demo-c-a") ?? []), ...(source.rows.get("krikbuzz-demo-c-b") ?? [])].filter((row) => row.seq > after && row.seq <= through).sort((a, b) => a.seq - b.seq).slice(0, take)
        : source.readPage(id, after, through, take),
    };
    const hub = new MatchHub(lineageSource); const socket = new FakeSocket();
    await hub.subscribe(socket as never, "demo", 0);
    hub.publish(event("krikbuzz-demo-c-b", 2));
    hub.publish({ type: "ai_commentary", matchId: "krikbuzz-demo-c-b", commentary: { id: "comment-2", ballId: "b-2", ballSeq: 2, text: "A new cycle delivery", source: "LOCAL_FALLBACK", createdAt: new Date() } });
    hub.publish({ type: "chat_message", matchId: "krikbuzz-demo-c-b", message: { id: "chat-2", user: { id: "u", displayName: "Fan" }, text: "New cycle", createdAt: new Date() } });
    hub.publish({ type: "leaderboard_update", matchId: "krikbuzz-demo-c-b", inningsId: "i2", overIndex: 0, actualRuns: 5, settledCount: 1 });
    assert.deepEqual(socket.decoded().map((message) => message.type), ["ball", "ball", "ai_commentary", "chat_message", "leaderboard_update"]);
    assert.equal(socket.decoded()[1]?.matchId, "krikbuzz-demo-c-b"); assert.equal(socket.decoded()[1]?.seq, 2);
    assert.equal(hub.clientCount("demo"), 1);
  });
  it("replays demo balls from multiple persisted cycles in sequence without gaps or duplicates", async () => {
    class MultiCycleSource extends Source {
      async matchExists() { return true; }
      async resolveMatchId(id: string) { return id === "demo" ? "krikbuzz-demo-c-c" : id; }
      async highWater(id: string) {
        return id === "demo" ? Math.max(...[...(this.rows.get("krikbuzz-demo-c-a") ?? []), ...(this.rows.get("krikbuzz-demo-c-b") ?? []), ...(this.rows.get("krikbuzz-demo-c-c") ?? [])].map((row) => row.seq), 0) : super.highWater(id);
      }
      async sequenceFloor(id: string) { return id === "demo" ? 1 : 1; }
      async readPage(id: string, afterSeq: number, throughSeq: number, take: number) {
        const rows = id === "demo" ? ["krikbuzz-demo-c-a", "krikbuzz-demo-c-b", "krikbuzz-demo-c-c"].flatMap((cycle) => this.rows.get(cycle) ?? []) : this.rows.get(id) ?? [];
        this.pageCalls += 1;
        return rows.filter((row) => row.seq > afterSeq && row.seq <= throughSeq).sort((a, b) => a.seq - b.seq).slice(0, take);
      }
    }
    const source = new MultiCycleSource();
    source.rows.set("krikbuzz-demo-c-a", [event("krikbuzz-demo-c-a", 10), event("krikbuzz-demo-c-a", 11)]);
    source.rows.set("krikbuzz-demo-c-b", [event("krikbuzz-demo-c-b", 12), event("krikbuzz-demo-c-b", 13)]);
    source.rows.set("krikbuzz-demo-c-c", [event("krikbuzz-demo-c-c", 14)]);
    const socket = new FakeSocket(); const hub = new MatchHub(source);
    await hub.subscribe(socket as never, "demo", 9);
    assert.deepEqual(socket.decoded().map((row) => row.seq), [10, 11, 12, 13, 14]);
    assert.deepEqual(socket.decoded().map((row) => row.type), ["ball", "ball", "ball", "ball", "ball"]);
    assert.deepEqual((await readCompleteHistory(source, "demo", 11)).map((row) => row.seq), [12, 13, 14]);
  });
  it("buffers live arrivals during replay and flushes them after history", async () => {
    const source = new Source(); source.rows.set("m", [event("m", 1), event("m", 2)]);
    source.pageSize = 1;
    let unblock!: () => void; let calls = 0;
    source.gate = () => { calls += 1; return calls === 2 ? new Promise<void>((resolve) => { unblock = resolve; }) : Promise.resolve(); };
    const hub = new MatchHub(source); const socket = new FakeSocket(); const replay = hub.subscribe(socket as never, "m", 0);
    while (!unblock) await new Promise((resolve) => setImmediate(resolve));
    hub.publish(event("m", 4)); hub.publish(event("m", 3)); unblock(); await replay;
    assert.deepEqual(socket.decoded().map((row) => row.seq), [1, 2, 3, 4]);
  });
  it("does not duplicate a committed event seen in both replay and live buffer", async () => {
    const source = new Source(); source.rows.set("m", [event("m", 1)]);
    let unblock!: () => void;
    source.gate = () => new Promise<void>((resolve) => { unblock = resolve; });
    const hub = new MatchHub(source); const socket = new FakeSocket(); const replay = hub.subscribe(socket as never, "m", 0);
    while (!unblock) await new Promise((resolve) => setImmediate(resolve));
    hub.publish(event("m", 1)); unblock(); await replay;
    assert.deepEqual(socket.decoded().map((row) => row.seq), [1]);
  });
  it("handles empty replay and since zero", async () => {
    const source = new Source(); const empty = new FakeSocket(); await new MatchHub(source).subscribe(empty as never, "m", 0);
    assert.deepEqual(empty.decoded(), []);
    source.rows.set("m", [event("m", 1), event("m", 2)]);
    const sinceZero = new FakeSocket(); await new MatchHub(source).subscribe(sinceZero as never, "m", 0);
    assert.deepEqual(sinceZero.decoded().map((row) => row.seq), [1, 2]);
  });
  it("starts a fresh demo subscription at the carried floor when the active cycle is empty", async () => {
    const source: MatchEventSource = {
      matchExists: async () => true,
      highWater: async (id) => id === "demo" ? 100 : 0,
      sequenceFloor: async (id, since) => id === "demo" && since === 0 ? 101 : 1,
      readPage: async () => [],
    };
    const socket = new FakeSocket(); const hub = new MatchHub(source);
    await hub.subscribe(socket as never, "demo", 0);
    assert.deepEqual(socket.decoded(), []);
    hub.publish(event("krikbuzz-demo-c-new", 101));
    assert.deepEqual(socket.decoded().map((row) => row.seq), [101]);
  });
  it("replays a new demo cycle from its carried sequence floor after reconnect", async () => {
    class CycleSource extends Source {
      async sequenceFloor() { return 101; }
    }
    const source = new CycleSource();
    source.rows.set("cycle", [event("cycle", 101), event("cycle", 102)]);
    const socket = new FakeSocket(); const hub = new MatchHub(source);
    await hub.subscribe(socket as never, "cycle", 8);
    assert.deepEqual(socket.decoded().map((row) => row.seq), [101, 102]);
    hub.publish(event("cycle", 103));
    assert.deepEqual(socket.decoded().map((row) => row.seq), [101, 102, 103]);
  });
  it("detects invalid sequence query values", () => {
    assert.equal(parseSince(undefined), 0); assert.equal(parseSince("0"), 0); assert.equal(parseSince("12"), 12);
    for (const invalid of ["-1", "1.2", "nope", "9007199254740992", ["1", "2"]]) assert.equal(parseSince(invalid), null);
  });
  it("paginates large replay histories without omitting rows", async () => {
    const source = new Source(); source.rows.set("m", Array.from({ length: 1201 }, (_, i) => event("m", i + 1)));
    const all = await readCompleteHistory(source, "m", 0);
    assert.equal(all.length, 1201);
    assert.equal(source.pageCalls, 3);
  });
  it("cleans up disconnected clients", async () => {
    const hub = new MatchHub(new Source()); const socket = new FakeSocket(); await hub.subscribe(socket as never, "m", 0);
    assert.equal(hub.clientCount("m"), 1); socket.close(); assert.equal(hub.clientCount("m"), 0);
  });
  it("closes a slow client so it can reconnect and recover instead of losing events", async () => {
    const hub = new MatchHub(new Source()); const socket = new FakeSocket(); await hub.subscribe(socket as never, "m", 0);
    socket.bufferedAmount = 2_000_000; hub.publish(event("m", 1));
    assert.equal(socket.closes[0]?.code, 1013); assert.equal(hub.clientCount("m"), 0);
  });
});

describe("match REST endpoints", () => {
  async function testServer(data: any) {
    const app = express(); app.use("/api/matches", createMatchesRouter(data));
    const server: Server = createServer(app); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address() as { port: number };
    return { request: (path: string) => fetch(`http://127.0.0.1:${address.port}${path}`), close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }
  it("returns ascending ball history and validates since/match errors", async () => {
    const data = { matchExists: async (id: string) => id === "m", readAllAfter: async (_id: string, since: number) => [event("m", 1), event("m", 2)].filter((row) => row.seq > since), snapshot: async () => null };
    const server = await testServer(data);
    try {
      const response = await server.request("/api/matches/m/balls?since=0"); const payload = await response.json() as { balls: Array<{ seq: number }> };
      assert.equal(response.status, 200); assert.deepEqual(payload.balls.map((row) => row.seq), [1, 2]);
      assert.equal((await server.request("/api/matches/m/balls?since=-1")).status, 400);
      assert.equal((await server.request("/api/matches/missing/balls")).status, 404);
    } finally { await server.close(); }
  });
  it("returns the authoritative latest score snapshot separately from history", async () => {
    const expected = { match: { id: "m", source: "SIMULATED", status: "LIVE", nextBallSeq: 8 }, innings: [{ score: { totalRuns: 19, overs: "3.1" } }] };
    const server = await testServer({ matchExists: async () => true, readAllAfter: async () => [], snapshot: async () => expected });
    try { const response = await server.request("/api/matches/m"); assert.deepEqual(await response.json(), expected); }
    finally { await server.close(); }
  });
  it("returns a safe 500 response for history storage failures", async () => {
    const server = await testServer({ matchExists: async () => true, readAllAfter: async () => { throw new Error("private db detail"); }, snapshot: async () => null });
    try { const response = await server.request("/api/matches/m/balls?since=0"); assert.equal(response.status, 500); }
    finally { await server.close(); }
  });
});

describe("persistence publication boundary", () => {
  function fakeDb(failBall = false, rawQuery?: (query: string, values: unknown[]) => void) {
    let saved: any;
    const inning = { id: "i", inningsNumber: 1, status: "NOT_STARTED", oversLimit: 20, targetRuns: null, startedAt: null, completedAt: null, battingTeamId: "team-a" };
    const tx: any = {
      async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
        const query = strings.join("?"); rawQuery?.(query, values);
        return query.includes("SimulatorLease") ? [{ ownerId: "owner", leaseValid: true }] : [{ id: "i" }];
      },
      match: { async update({ where }: any) { return where.id ? (saved ? {} : { nextBallSeq: 2, status: "LIVE", format: "T20", teamAId: "team-a", teamBId: "team-b", startedAt: null }) : {}; } },
      innings: { async findFirst() { return inning; }, async update() {}, async findMany() { return [{ ...inning, balls: [saved] }]; } },
      ball: {
        async create({ data }: any) { if (failBall) throw new Error("simulated insert failure"); saved = { ...data, id: "saved-ball", occurredAt: new Date(), recordedAt: new Date() }; return saved; },
        async findMany() { return [saved]; },
      },
    };
    return { $transaction: (callback: (tx: any) => Promise<unknown>) => callback(tx) } as never;
  }
  it("publishes only after persistence transaction resolves", async () => {
    let committed = false; let published = 0;
    const db: any = fakeDb(); const original = db.$transaction;
    db.$transaction = async (callback: any) => { const result = await original(callback); committed = true; return result; };
    await persistDelivery(db, command(), { onCommitted: () => { assert.equal(committed, true); published += 1; } });
    assert.equal(published, 1);
  });
  it("does not publish if persistence fails", async () => {
    let published = 0;
    await assert.rejects(persistDelivery(fakeDb(true), command(), { onCommitted: () => { published += 1; } }));
    assert.equal(published, 0);
  });
  it("checks the stable demo coordinator lease while persisting a cycle-specific match", async () => {
    let leaseId: unknown;
    await persistDelivery(fakeDb(false, (query, values) => { if (query.includes("SimulatorLease")) leaseId = values[0]; }), { ...command(), matchId: "krikbuzz-demo-c-cycle" }, { simulatorOwnerId: "owner", simulatorLeaseId: "krikbuzz-demo-t20" });
    assert.equal(leaseId, "krikbuzz-demo-t20");
  });
});

describe("50-client websocket latency", () => {
  it("resolves the stable demo alias to the active cycle before replay", async () => {
    class CycleSource extends Source {
      async resolveMatchId(matchId: string) { return matchId === "demo" ? "krikbuzz-demo-c-current" : matchId; }
      async highWater(matchId: string) { return matchId === "demo" ? Math.max(...[...(this.rows.get("krikbuzz-demo-c-current") ?? []), ...(this.rows.get("krikbuzz-demo-c-next") ?? [])].map((row) => row.seq), 0) : super.highWater(matchId); }
      async sequenceFloor() { return 1; }
      async readPage(matchId: string, after: number, through: number, take: number) {
        if (matchId !== "demo") return super.readPage(matchId, after, through, take);
        return ["krikbuzz-demo-c-current", "krikbuzz-demo-c-next"].flatMap((id) => this.rows.get(id) ?? []).filter((row) => row.seq > after && row.seq <= through).sort((a, b) => a.seq - b.seq).slice(0, take);
      }
    }
    const source = new CycleSource(); source.rows.set("krikbuzz-demo-c-current", [event("krikbuzz-demo-c-current", 1)]); source.rows.set("krikbuzz-demo-c-next", []);
    const hub = new MatchHub(source); const server = createServer(); const installed = installMatchWebSocket(server, source, hub);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const client = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=0`);
    try {
      const message = await new Promise<{ type: string; matchId: string; seq: number }>((resolve, reject) => {
        client.once("message", (raw) => resolve(JSON.parse(raw.toString())));
        client.once("error", reject);
      });
      assert.deepEqual(message, { ...event("krikbuzz-demo-c-current", 1), type: "ball" });
      assert.equal(hub.clientCount("demo"), 1);
      hub.publish(event("krikbuzz-demo-c-next", 2));
      const next = await new Promise<{ type: string; matchId: string; seq: number }>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Next-cycle ball was not delivered")), 1000);
        client.once("message", (raw) => { clearTimeout(timeout); resolve(JSON.parse(raw.toString())); });
      });
      assert.deepEqual(next, event("krikbuzz-demo-c-next", 2));
    } finally { client.close(); installed.close(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
  it("delivers each committed event to 50 connected clients within one second", async () => {
    const source = new Source(); const hub = new MatchHub(source); const server = createServer();
    const installed = installMatchWebSocket(server, source, hub);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const clients = Array.from({ length: 50 }, () => new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=m&since=0`));
    try {
      await Promise.all(clients.map((client) => new Promise<void>((resolve, reject) => { client.once("open", resolve); client.once("error", reject); })));
      const connectedAt = Date.now();
      while (hub.clientCount("m") < 50) await new Promise((resolve) => setImmediate(resolve));
      const received = Promise.all(clients.map((client) => new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Timed out waiting for ball event")), 1000);
        client.once("message", (raw) => { clearTimeout(timeout); const message = JSON.parse(raw.toString()) as { type: string; seq: number }; if (message.type !== "ball" || message.seq !== 1) reject(new Error("Unexpected event")); else resolve(); });
      })));
      hub.publish(event("m", 1)); await received;
      const latencyMs = Date.now() - connectedAt;
      console.info(`50-client committed-ball delivery latency: ${latencyMs}ms`);
      assert.ok(latencyMs < 1000);
    } finally {
      for (const client of clients) client.close(); installed.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  it("rejects invalid since values and unknown matches during WebSocket handshake", async () => {
    const source = new Source(); source.exists = false; const server = createServer();
    const installed = installMatchWebSocket(server, source, new MatchHub(source));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const statusFor = (path: string) => new Promise<number>((resolve, reject) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}${path}`);
      client.once("unexpected-response", (_request, response) => { resolve(response.statusCode ?? 0); response.destroy(); });
      client.once("error", reject);
    });
    try {
      assert.equal(await statusFor("/ws?matchId=m&since=-1"), 400);
      assert.equal(await statusFor("/ws?matchId=missing&since=0"), 404);
    } finally { installed.close(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
  it("enforces the production browser-origin allowlist during WebSocket upgrade", async () => {
    const source = new Source(); const server = createServer();
    const installed = installMatchWebSocket(server, source, new MatchHub(source), { environment: "production", allowedOrigins: ["https://krikbuzz.example"] });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const statusFor = (origin: string) => new Promise<number>((resolve, reject) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=m&since=0`, { headers: { Origin: origin } });
      client.once("unexpected-response", (_request, response) => { resolve(response.statusCode ?? 0); response.destroy(); });
      client.once("open", () => { client.close(); resolve(101); });
      client.once("error", (error) => { if (!client.listenerCount("unexpected-response")) reject(error); });
    });
    try {
      assert.equal(await statusFor("https://krikbuzz.example"), 101);
      assert.equal(await statusFor("https://untrusted.example"), 403);
    } finally { installed.close(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
});

describe("viewer disconnect isolation", () => {
  it("does not pause the independent simulator lifecycle", async () => {
    let tick: (() => void) | undefined; let deliveries = 0;
    const deps: DemoLifecycleDeps = {
      probe: async () => undefined, claim: async () => true, release: async () => undefined,
      step: async () => { deliveries += 1; return { status: "DELIVERY" }; },
      timer: { set: (callback) => { tick = callback; return callback; }, clear: () => { tick = undefined; } },
      log: () => undefined, delayMs: 5, ownerId: "test",
    };
    const lifecycle = new DemoSimulatorLifecycle(deps); await lifecycle.start();
    const hub = new MatchHub(new Source()); const client = new FakeSocket(); await hub.subscribe(client as never, "m", 0); client.close();
    tick?.(); await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(deliveries, 1); assert.equal(lifecycle.isRunning, true); await lifecycle.stop();
  });
});
