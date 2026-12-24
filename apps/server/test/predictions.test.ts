import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import { SignJWT } from "jose";
import { persistDelivery } from "../src/cricket/persistence.js";
import { calculateOver } from "../src/cricket/scoring.js";
import type { DeliveryCommand, PersistedDelivery } from "../src/cricket/types.js";
import { createPredictionsRouter } from "../src/routes/predictions.js";
import { nextDemoCycleOpportunity, nextPredictionOpportunity, PredictionRequestError, rankLeaderboard, type LeaderboardRow, type PredictionInput, type PredictionRepository } from "../src/predictions/repository.js";
import { scorePrediction, settlePredictionsInTransaction, settleUnbowledPredictionsInTransaction, type StoredPredictionBucket } from "../src/predictions/settlement.js";

const secret = "m4-test-only-secret-32-characters-long";
const key = new TextEncoder().encode(secret);
async function token(role: "FAN" | "ADMIN", id = `${role.toLowerCase()}-1`) {
  return new SignJWT({ role }).setProtectedHeader({ alg: "HS256" }).setSubject(id)
    .setIssuer("krikbuzz-live").setAudience("krikbuzz-live-api").setExpirationTime("1h").sign(key);
}
const input: PredictionInput = { userId: "fan-1", matchId: "m1", inningsNumber: 1, overIndex: 12, bucket: "6-10" };

class MemoryPredictions implements PredictionRepository {
  matches = new Set(["m1", "m2"]);
  innings = new Map<string, { status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED"; limit: number }>([["m1:1", { status: "IN_PROGRESS", limit: 20 }], ["m1:2", { status: "NOT_STARTED", limit: 20 }], ["m2:1", { status: "IN_PROGRESS", limit: 20 }]]);
  started = new Set<string>();
  opportunities = new Map<string, number>([["m1:1", 0], ["m1:2", 0], ["m2:1", 0]]);
  predictions: Array<PredictionInput & { id: string; points: number; storedBucket: StoredPredictionBucket; submittedAt: Date }> = [];
  names = new Map([["fan-1", "Casey"], ["fan-2", "Ari"], ["fan-3", "Blair"]]);
  private lockTail: Promise<void> = Promise.resolve();
  private async locked<T>(work: () => T | Promise<T>): Promise<T> {
    const previous = this.lockTail;
    let unlock!: () => void;
    this.lockTail = new Promise<void>((resolve) => { unlock = resolve; });
    await previous;
    try { return await work(); } finally { unlock(); }
  }
  async markStarted(matchId: string, inningsNumber: number, overIndex: number) {
    return this.locked(() => { this.started.add(`${matchId}:${inningsNumber}:${overIndex}`); });
  }
  setOpportunity(matchId: string, inningsNumber: number, overIndex: number) { this.opportunities.set(`${matchId}:${inningsNumber}`, overIndex); }
  async submit(value: PredictionInput) {
    if (!this.matches.has(value.matchId)) throw new PredictionRequestError("MATCH_NOT_FOUND");
    return this.locked(() => {
      const innings = this.innings.get(`${value.matchId}:${value.inningsNumber}`);
      if (!innings) throw new PredictionRequestError("INNINGS_NOT_FOUND");
      if (innings.status === "COMPLETED") throw new PredictionRequestError("INNINGS_COMPLETED");
      if (value.overIndex >= innings.limit) throw new PredictionRequestError("OVER_OUT_OF_RANGE");
      const overKey = `${value.matchId}:${value.inningsNumber}:${value.overIndex}`;
      if (this.started.has(overKey)) throw new PredictionRequestError("OVER_STARTED");
      if (this.opportunities.get(`${value.matchId}:${value.inningsNumber}`) !== value.overIndex) throw new PredictionRequestError("OPPORTUNITY_CLOSED");
      if (this.predictions.some((prediction) => prediction.userId === value.userId && prediction.matchId === value.matchId && prediction.inningsNumber === value.inningsNumber && prediction.overIndex === value.overIndex)) throw new PredictionRequestError("DUPLICATE_PREDICTION");
      const storedBucket: StoredPredictionBucket = value.bucket === "0-5" ? "ZERO_TO_FIVE" : value.bucket === "6-10" ? "SIX_TO_TEN" : "ELEVEN_PLUS";
      const saved = { ...value, id: `prediction-${this.predictions.length + 1}`, points: 0, storedBucket, submittedAt: new Date() };
      this.predictions.push(saved);
      return { id: saved.id, inningsId: `innings-${value.inningsNumber}`, overIndex: value.overIndex, bucket: storedBucket, points: 0, status: "PENDING", submittedAt: saved.submittedAt };
    });
  }
  async getForUser(userId: string, matchId: string, inningsNumber: number, overIndex: number) {
    if (!this.matches.has(matchId)) return { matchExists: false, prediction: null };
    const row = this.predictions.find((prediction) => prediction.userId === userId && prediction.matchId === matchId && prediction.inningsNumber === inningsNumber && prediction.overIndex === overIndex);
    if (!row) return { matchExists: true, prediction: null };
    const bucket = row.storedBucket === "ZERO_TO_FIVE" ? "0-5" : row.storedBucket === "SIX_TO_TEN" ? "6-10" : "11+";
    return { matchExists: true, prediction: { id: row.id, innings: inningsNumber, over: overIndex + 1, bucket, points: row.points, status: "PENDING" as const, submittedAt: row.submittedAt, settledAt: null } };
  }
  async leaderboard(matchId: string): Promise<LeaderboardRow[] | null> {
    if (!this.matches.has(matchId)) return null;
    const sums = new Map<string, number>();
    for (const prediction of this.predictions.filter((row) => row.matchId === matchId)) sums.set(prediction.userId, (sums.get(prediction.userId) ?? 0) + prediction.points);
    return rankLeaderboard([...sums].map(([userId, points]) => ({ userId, points })), [...sums.keys()].map((id) => ({ id, name: this.names.get(id) ?? "Unknown fan" })));
  }
}

async function startApi(repository = new MemoryPredictions()) {
  const app = express(); app.use(express.json()); app.use("/api", createPredictionsRouter(repository, secret));
  const server: Server = createServer(app); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return { repository, request: async (path: string, role?: "FAN" | "ADMIN", id?: string, body?: unknown) => fetch(`http://127.0.0.1:${address.port}${path}`, { method: body === undefined ? "GET" : "POST", headers: { ...(role ? { authorization: `Bearer ${await token(role, id)}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("prediction API", () => {
  it("accepts only the next permitted over and maps the 1-based UI over to zero-based storage", async () => {
    const api = await startApi();
    try {
      const response = await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 1, over: 1, bucket: "6-10" });
      const body = await response.json() as { prediction: { over: number; bucket: string; status: string } };
      assert.equal(response.status, 201); assert.equal(body.prediction.over, 1); assert.equal(body.prediction.bucket, "6-10"); assert.equal(body.prediction.status, "PENDING");
      assert.equal(api.repository.predictions[0]?.overIndex, 0);
    } finally { await api.close(); }
  });
  it("requires authentication and FAN role", async () => {
    const api = await startApi();
    try {
      assert.equal((await api.request("/api/matches/m1/predictions", undefined, undefined, { innings: 1, over: 1, bucket: "0-5" })).status, 401);
      assert.equal((await api.request("/api/matches/m1/predictions", "ADMIN", undefined, { innings: 1, over: 1, bucket: "0-5" })).status, 403);
    } finally { await api.close(); }
  });
  it("returns only the signed-in fan's saved prediction or null", async () => {
    const api = await startApi();
    try {
      assert.equal((await api.request("/api/matches/m1/predictions?innings=1&over=1")).status, 401);
      assert.equal((await api.request("/api/matches/m1/predictions?innings=1&over=1", "ADMIN")).status, 403);
      await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 1, over: 1, bucket: "6-10" });
      const saved = await api.request("/api/matches/m1/predictions?innings=1&over=1", "FAN", "fan-1");
      const privateView = await api.request("/api/matches/m1/predictions?innings=1&over=1", "FAN", "fan-2");
      const missingMatch = await api.request("/api/matches/missing/predictions?innings=1&over=1", "FAN", "fan-1");
      assert.equal(saved.status, 200); assert.equal((await saved.json() as any).prediction.bucket, "6-10");
      assert.deepEqual((await privateView.json() as any).prediction, null);
      assert.equal(missingMatch.status, 404);
      assert.equal((await api.request("/api/matches/m1/predictions?innings=0&over=-1", "FAN", "fan-1")).status, 400);
    } finally { await api.close(); }
  });
  it("rejects invalid buckets, matches, innings, duplicates and started overs", async () => {
    const api = await startApi();
    try {
      assert.equal((await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 1, over: 1, bucket: "7-9" })).status, 400);
      assert.equal((await api.request("/api/matches/missing/predictions", "FAN", "fan-1", { innings: 1, over: 1, bucket: "0-5" })).status, 404);
      assert.equal((await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 3, over: 1, bucket: "0-5" })).status, 404);
      assert.equal((await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 1, over: 1, bucket: "0-5" })).status, 201);
      assert.equal((await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 1, over: 1, bucket: "6-10" })).status, 409);
      await api.repository.markStarted("m1", 1, 0);
      assert.equal((await api.request("/api/matches/m1/predictions", "FAN", "fan-2", { innings: 1, over: 1, bucket: "0-5" })).status, 409);
    } finally { await api.close(); }
  });
  it("rejects a later unstarted over as a closed opportunity", async () => {
    const api = await startApi();
    try {
      const response = await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 1, over: 2, bucket: "0-5" });
      assert.equal(response.status, 409);
      assert.equal((await response.json() as any).error.code, "OPPORTUNITY_CLOSED");
      assert.equal(api.repository.predictions.length, 0);
    } finally { await api.close(); }
  });
  it("accepts the next innings over after the prior innings completes", async () => {
    const repository = new MemoryPredictions(); repository.setOpportunity("m1", 2, 0);
    const api = await startApi(repository);
    try {
      const response = await api.request("/api/matches/m1/predictions", "FAN", "fan-1", { innings: 2, over: 1, bucket: "0-5" });
      assert.equal(response.status, 201);
      assert.equal(repository.predictions[0]?.inningsNumber, 2);
      assert.equal(repository.predictions[0]?.overIndex, 0);
    } finally { await api.close(); }
  });
  it("serializes a first-ball race with prediction submission", async () => {
    const deliveryWins = new MemoryPredictions();
    deliveryWins.setOpportunity("m1", 1, 4);
    const delivery = deliveryWins.markStarted("m1", 1, 4);
    const request = deliveryWins.submit({ ...input, overIndex: 4 });
    await delivery;
    await assert.rejects(request, (error: unknown) => error instanceof PredictionRequestError && error.code === "OVER_STARTED");
    const predictionWins = new MemoryPredictions();
    predictionWins.setOpportunity("m1", 1, 4);
    const accepted = predictionWins.submit({ ...input, overIndex: 4 });
    const firstBall = predictionWins.markStarted("m1", 1, 4);
    await accepted; await firstBall;
    await assert.rejects(predictionWins.submit({ ...input, userId: "fan-2", overIndex: 4 }), (error: unknown) => error instanceof PredictionRequestError && error.code === "OVER_STARTED");
  });
  it("does not let concurrent requests submit a future unstarted over", async () => {
    const repository = new MemoryPredictions();
    const outcomes = await Promise.allSettled([
      repository.submit({ ...input, userId: "fan-1", overIndex: 1 }),
      repository.submit({ ...input, userId: "fan-2", overIndex: 1 }),
    ]);
    assert.equal(repository.predictions.length, 0);
    assert.ok(outcomes.every((row) => row.status === "rejected" && row.reason instanceof PredictionRequestError && row.reason.code === "OPPORTUNITY_CLOSED"));
  });
  it("keeps the leaderboard public and isolates totals to the requested match", async () => {
    const api = await startApi();
    try {
      api.repository.predictions.push({ ...input, id: "p1", points: 10, storedBucket: "SIX_TO_TEN", submittedAt: new Date() });
      api.repository.predictions.push({ ...input, id: "p2", userId: "fan-2", points: 10, storedBucket: "SIX_TO_TEN", submittedAt: new Date() });
      api.repository.predictions.push({ ...input, id: "p3", matchId: "m2", userId: "fan-3", points: 20, storedBucket: "ELEVEN_PLUS", submittedAt: new Date() });
      const response = await api.request("/api/matches/m1/leaderboard");
      const body = await response.json() as { leaderboard: LeaderboardRow[] };
      assert.equal(response.status, 200); assert.deepEqual(body.leaderboard, [{ displayName: "Ari", points: 10, rank: 1 }, { displayName: "Casey", points: 10, rank: 2 }]);
      assert.equal(JSON.stringify(body).includes("email"), false); assert.equal((await api.request("/api/matches/missing/leaderboard")).status, 404);
    } finally { await api.close(); }
  });
});

describe("persisted next-over prediction opportunity", () => {
  const innings = (inningsNumber: number, balls: PersistedDelivery[], status = "IN_PROGRESS") => ({
    id: `i${inningsNumber}`, inningsNumber, status, oversLimit: 20, targetRuns: inningsNumber === 2 ? 121 : null, balls,
  });
  const match = (changes: Partial<Parameters<typeof nextPredictionOpportunity>[0]> = {}) => ({
    id: "match", status: "LIVE", source: "SIMULATED", format: "T20", currentInningsNumber: 1,
    createdAt: new Date("2026-01-01T00:00:00Z"), innings: [], ...changes,
  });
  it("opens only the next over after the current over has started or completed", () => {
    const six = Array.from({ length: 6 }, (_, index) => persisted(index + 1, 0));
    assert.deepEqual(nextPredictionOpportunity(match({ innings: [innings(1, six)] })), { inningsNumber: 1, overIndex: 1 });
    const startedByWide = persisted(1, 0, { legalDelivery: false, extraType: "WIDE", extraRuns: 1, totalRuns: 1 });
    assert.deepEqual(nextPredictionOpportunity(match({ innings: [innings(1, [startedByWide])] })), { inningsNumber: 1, overIndex: 1 });
  });
  it("moves from innings 1 over 20 to innings 2 over 1", () => {
    const firstInnings = Array.from({ length: 120 }, (_, index) => persisted(index + 1, Math.floor(index / 6)));
    assert.deepEqual(nextPredictionOpportunity(match({ innings: [innings(1, firstInnings), innings(2, [], "NOT_STARTED")] })), { inningsNumber: 2, overIndex: 0 });
  });
  it("opens next-cycle innings 1 over 1 after completion or once innings 2's final over starts", () => {
    const nextCycle = { id: "krikbuzz-demo-c-next", status: "SCHEDULED", source: "SIMULATED", format: "T20" };
    const completedPrevious = match({ id: "krikbuzz-demo-c-prev", status: "COMPLETED", currentInningsNumber: 2 });
    assert.deepEqual(nextDemoCycleOpportunity(nextCycle, completedPrevious), { inningsNumber: 1, overIndex: 0 });
    assert.equal(nextDemoCycleOpportunity(nextCycle, null), null);

    const firstInnings = Array.from({ length: 120 }, (_, index) => persisted(index + 1, Math.floor(index / 6)));
    const secondInningsBeforeFinalOver = Array.from({ length: 114 }, (_, index) => persisted(index + 1, Math.floor(index / 6)));
    const secondInningsFinalOverStarted = Array.from({ length: 115 }, (_, index) => persisted(index + 1, Math.floor(index / 6)));
    const beforeFinalOver = match({
      id: "krikbuzz-demo-c-prev", currentInningsNumber: 2,
      innings: [innings(1, firstInnings, "COMPLETED"), innings(2, secondInningsBeforeFinalOver)],
    });
    const finalOverStarted = match({
      id: "krikbuzz-demo-c-prev", currentInningsNumber: 2,
      innings: [innings(1, firstInnings, "COMPLETED"), innings(2, secondInningsFinalOverStarted)],
    });
    assert.equal(nextDemoCycleOpportunity(nextCycle, beforeFinalOver), null);
    assert.deepEqual(nextDemoCycleOpportunity(nextCycle, finalOverStarted), { inningsNumber: 1, overIndex: 0 });
  });
});

describe("prediction scoring and idempotent settlement", () => {
  it("scores exact, adjacent, and non-adjacent buckets", () => {
    assert.equal(scorePrediction("ZERO_TO_FIVE", 5), 10);
    assert.equal(scorePrediction("ZERO_TO_FIVE", 6), 3);
    assert.equal(scorePrediction("ZERO_TO_FIVE", 11), 0);
    assert.equal(scorePrediction("SIX_TO_TEN", 11), 3);
    assert.equal(scorePrediction("ELEVEN_PLUS", 8), 3);
  });
  it("includes extras in over totals", () => {
    const balls: PersistedDelivery[] = [
      { id: "w", matchId: "m", inningsId: "i", seq: 1, overIndex: 0, deliveryIndex: 1, batterId: "a", nonStrikerId: "b", bowlerId: "c", batterRuns: 0, extraType: "WIDE", extraRuns: 2, totalRuns: 2, wicketType: null, dismissedPlayerId: null, fielderId: null, legalDelivery: false, correctionOfId: null, isVoided: false },
      { id: "b", matchId: "m", inningsId: "i", seq: 2, overIndex: 0, deliveryIndex: 2, batterId: "a", nonStrikerId: "b", bowlerId: "c", batterRuns: 4, extraType: null, extraRuns: 0, totalRuns: 4, wicketType: null, dismissedPlayerId: null, fielderId: null, legalDelivery: true, correctionOfId: null, isVoided: false },
    ];
    assert.equal(calculateOver(balls, 0).totalRuns, 6);
    assert.equal(scorePrediction("SIX_TO_TEN", calculateOver(balls, 0).totalRuns), 10);
  });
  it("settles pending predictions once and ignores retries", async () => {
    let status = "PENDING"; let points = 0;
    const tx: any = { prediction: {
      async findMany() { return status === "PENDING" ? [{ id: "p", bucket: "SIX_TO_TEN" }] : []; },
      async updateMany({ where, data }: any) { if (where.status !== status || status !== "PENDING") return { count: 0 }; status = data.status; points = data.points; return { count: 1 }; },
    } };
    assert.equal(await settlePredictionsInTransaction(tx, { matchId: "m", inningsId: "i", overIndex: 0, actualRuns: 9 }), 1);
    assert.equal(await settlePredictionsInTransaction(tx, { matchId: "m", inningsId: "i", overIndex: 0, actualRuns: 9 }), 0);
    assert.equal(points, 10);
  });
  it("settles predictions for overs that never started to zero", async () => {
    let query: any;
    const count = await settleUnbowledPredictionsInTransaction({ prediction: { async updateMany(args) { query = args; return { count: 3 }; } } }, { matchId: "m1", inningsId: "i1", afterOverIndex: 4 });
    assert.equal(count, 3);
    assert.deepEqual(query.where, { matchId: "m1", inningsId: "i1", overIndex: { gt: 4 }, status: "PENDING" });
    assert.equal(query.data.points, 0); assert.equal(query.data.status, "SETTLED");
  });
  it("breaks leaderboard ties deterministically by display name", () => {
    assert.deepEqual(rankLeaderboard([{ userId: "z", points: 10 }, { userId: "a", points: 10 }, { userId: "b", points: 5 }], [{ id: "z", name: "Zoe" }, { id: "a", name: "Amy" }, { id: "b", name: "Bea" }]), [
      { displayName: "Amy", points: 10, rank: 1 }, { displayName: "Zoe", points: 10, rank: 2 }, { displayName: "Bea", points: 5, rank: 3 },
    ]);
  });
});

function persisted(seq: number, overIndex = 0, extra: Partial<PersistedDelivery> = {}): PersistedDelivery {
  return { id: `old-${seq}`, matchId: "m", inningsId: "i", seq, overIndex, deliveryIndex: seq, batterId: "a", nonStrikerId: "b", bowlerId: "c", batterRuns: 0, extraType: null, extraRuns: 0, totalRuns: 0, wicketType: null, dismissedPlayerId: null, fielderId: null, legalDelivery: true, correctionOfId: null, isVoided: false, ...extra };
}
function delivery(overrides: Partial<DeliveryCommand> = {}): DeliveryCommand {
  return { matchId: "m", inningsId: "i", overIndex: 0, deliveryIndex: 6, batterId: "a", nonStrikerId: "b", bowlerId: "c", batterRuns: 0, extraType: null, extraRuns: 0, totalRuns: 0, wicketType: null, dismissedPlayerId: null, fielderId: null, legalDelivery: true, correctionOfId: null, isVoided: false, ...overrides };
}
function fakePersistenceDb(options: { existing?: PersistedDelivery[]; targetRuns?: number | null; pending?: Array<{ id: string; bucket: StoredPredictionBucket; overIndex?: number }>; fail?: boolean } = {}) {
  const existing = options.existing ?? []; let saved: PersistedDelivery | undefined; let nextCall = 0;
  const pending = new Map((options.pending ?? []).map((row) => [row.id, { ...row, status: "PENDING" as string, points: 0 }]));
  const innings = { id: "i", inningsNumber: 1, status: "IN_PROGRESS", oversLimit: 20, targetRuns: options.targetRuns ?? null, startedAt: new Date(), completedAt: null, battingTeamId: "team-a" };
  const tx: any = {
    async $queryRaw() { return [{ id: "i" }]; },
    match: { async update() { nextCall += 1; return nextCall === 1 ? { nextBallSeq: existing.length + 2, status: "LIVE", format: "T20", teamAId: "team-a", teamBId: "team-b", startedAt: null } : {}; } },
    innings: { async findFirst() { return innings; }, async update() {}, async findMany() { return [{ ...innings, balls: [...existing, saved] }]; } },
    ball: {
      async create({ data }: any) { if (options.fail) throw new Error("write failed"); saved = { ...data, id: `new-${data.seq}` }; return saved; },
      async findMany({ where }: any) { return [...existing, saved].filter((ball) => !!ball && (where.overIndex === undefined || ball.overIndex === where.overIndex)); },
    },
    prediction: {
      async findMany({ where }: any) { return [...pending.values()].filter((row) => row.status === "PENDING" && (row.overIndex === undefined || row.overIndex === where.overIndex)); },
      async updateMany({ where, data }: any) {
        if (where.id) { const row = pending.get(where.id); if (!row || row.status !== where.status) return { count: 0 }; Object.assign(row, data); return { count: 1 }; }
        let count = 0;
        for (const row of pending.values()) if (row.status === where.status && row.overIndex !== undefined && row.overIndex > where.overIndex.gt) { Object.assign(row, data); count++; }
        return { count };
      },
    },
  };
  let committed = false;
  const db: any = { async $transaction(callback: (tx: any) => Promise<unknown>) { const result = await callback(tx); committed = true; return result; } };
  return { db, pending, isCommitted: () => committed };
}

describe("prediction settlement from persisted innings state", () => {
  it("does not settle after six physical attempts when only five are legal", async () => {
    const prior = [...Array.from({ length: 5 }, (_, index) => persisted(index + 1)), persisted(6, 0, { legalDelivery: false, extraType: "WIDE", extraRuns: 1, totalRuns: 1 })];
    const store = fakePersistenceDb({ existing: prior, pending: [{ id: "p", bucket: "SIX_TO_TEN" }] });
    let settlement: unknown;
    await persistDelivery(store.db, delivery({ deliveryIndex: 7, legalDelivery: false, extraType: "WIDE", extraRuns: 1, totalRuns: 1 }), { onPredictionsSettled: (event) => { settlement = event; } });
    assert.equal(settlement, undefined);
    assert.equal(store.pending.get("p")?.status, "PENDING");
  });
  it("settles on six legal balls and publishes results only after commit", async () => {
    const prior = Array.from({ length: 5 }, (_, index) => persisted(index + 1));
    const store = fakePersistenceDb({ existing: prior, pending: [{ id: "p", bucket: "ZERO_TO_FIVE" }] });
    const publications: string[] = [];
    await persistDelivery(store.db, delivery({ batterRuns: 4, totalRuns: 4 }), {
      onCommitted: () => { assert.equal(store.isCommitted(), true); publications.push("ball"); },
      onPredictionsSettled: (event) => { assert.equal(store.isCommitted(), true); publications.push(`${event.type}:${event.actualRuns}`); },
    });
    assert.deepEqual(publications, ["ball", "leaderboard_update:4"]);
    assert.equal(store.pending.get("p")?.points, 10);
  });
  it("settles an unfinished over when target completion ends the innings", async () => {
    const store = fakePersistenceDb({ targetRuns: 1, pending: [{ id: "p", bucket: "ZERO_TO_FIVE" }] });
    let result: { actualRuns: number; settledCount: number } | undefined;
    await persistDelivery(store.db, delivery({ batterRuns: 1, totalRuns: 1 }), { onPredictionsSettled: (event) => { result = event; } });
    assert.equal(result?.actualRuns, 1); assert.equal(result?.settledCount, 1);
  });
  it("settles future predictions to zero when a chase ends before those overs start", async () => {
    const store = fakePersistenceDb({ targetRuns: 1, pending: [{ id: "current", bucket: "ZERO_TO_FIVE", overIndex: 0 }, { id: "future", bucket: "ELEVEN_PLUS", overIndex: 1 }] });
    let result: { actualRuns: number; settledCount: number } | undefined;
    await persistDelivery(store.db, delivery({ batterRuns: 1, totalRuns: 1 }), { onPredictionsSettled: (event) => { result = event; } });
    assert.equal(store.pending.get("current")?.points, 10);
    assert.equal(store.pending.get("future")?.points, 0);
    assert.equal(result?.settledCount, 2);
  });
});
