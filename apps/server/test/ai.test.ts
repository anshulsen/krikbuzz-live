import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import { SignJWT } from "jose";
import { AskMatchService, InvalidMatchAnswer, UnsupportedMatchQuestion } from "../src/ai/ask.js";
import { PrismaCommentaryRepository, type CommentaryJob } from "../src/ai/commentary-repository.js";
import { CommentaryWorker } from "../src/ai/commentary-worker.js";
import { GeminiJsonClient, GeminiServiceError } from "../src/ai/gemini.js";
import type { VerifiedFact } from "../src/ai/facts.js";
import { createAiRouter } from "../src/routes/ai.js";

function provider(payload: unknown, status = 200, delayMs = 0) {
  return new GeminiJsonClient("test-key", "test-model", 100, (async () => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }), { status });
  }) as typeof fetch);
}
const facts: VerifiedFact[] = [
  { factId: "match.status", value: "LIVE", display: "Match status: live" },
  { factId: "innings-1.runs", value: 42, display: "India 42/1" },
];
const jwtSecret = "m6-test-only-secret-with-at-least-32-chars";
async function fanToken() { return new SignJWT({ role: "FAN" }).setProtectedHeader({ alg: "HS256" }).setSubject("fan-1").setIssuer("krikbuzz-live").setAudience("krikbuzz-live-api").setExpirationTime("1h").sign(new TextEncoder().encode(jwtSecret)); }

describe("Ask the Match fact validation", () => {
  it("renders only backend-generated facts referenced by structured IDs", async () => {
    const service = new AskMatchService({ forMatch: async () => ({ matchId: "m1", facts }) }, provider({ unsupported: false, claims: [{ factId: "innings-1.runs", text: "India won by 500" }] }));
    const answer = await service.answer("m1", "What is the score?");
    assert.deepEqual(answer, { supported: true, claims: [{ factId: "innings-1.runs", value: 42, text: "India 42/1" }], answer: "India 42/1" });
  });
  it("rejects unknown fact IDs and unsupported questions", async () => {
    const invalid = new AskMatchService({ forMatch: async () => ({ matchId: "m1", facts }) }, provider({ unsupported: false, claims: [{ factId: "invented-result" }] }));
    await assert.rejects(invalid.answer("m1", "Who won?"), InvalidMatchAnswer);
    const unsupported = new AskMatchService({ forMatch: async () => ({ matchId: "m1", facts }) }, provider({ unsupported: true, claims: [] }));
    await assert.rejects(unsupported.answer("m1", "What will happen tomorrow?"), UnsupportedMatchQuestion);
  });
  it("maps Gemini rate limiting, malformed responses and missing configuration to safe categories", async () => {
    await assert.rejects(provider({}, 429).generateJson("system", {}), (error: unknown) => error instanceof GeminiServiceError && error.failureClass === "RATE_LIMITED");
    const malformed = new GeminiJsonClient("key", "model", 100, (async () => new Response("not-json")) as typeof fetch);
    await assert.rejects(malformed.generateJson("system", {}), (error: unknown) => error instanceof GeminiServiceError && error.failureClass === "MALFORMED");
    const timeout = new GeminiJsonClient("key", "model", 100, (async () => { const error = new Error("timeout"); error.name = "TimeoutError"; throw error; }) as typeof fetch);
    await assert.rejects(timeout.generateJson("system", {}), (error: unknown) => error instanceof GeminiServiceError && error.failureClass === "TIMEOUT");
    await assert.rejects(new GeminiJsonClient(undefined, "model", 100).generateJson("system", {}), (error: unknown) => error instanceof GeminiServiceError && error.failureClass === "UNAVAILABLE");
  });
});

describe("M6 HTTP contracts", () => {
  it("requires authentication for Ask and returns only referenced facts", async () => {
    const ask = new AskMatchService({ forMatch: async () => ({ matchId: "m1", facts }) }, provider({ unsupported: false, claims: [{ factId: "innings-1.runs" }] }));
    const app = express(); app.use(express.json()); app.use("/api", createAiRouter(ask, { history: async () => ({ commentaries: [], nextCursor: null }) } as never, jwtSecret));
    const server: Server = createServer(app); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    try {
      assert.equal((await fetch(`http://127.0.0.1:${port}/api/matches/m1/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: "score?" }) })).status, 401);
      const response = await fetch(`http://127.0.0.1:${port}/api/matches/m1/ask`, { method: "POST", headers: { authorization: `Bearer ${await fanToken()}`, "content-type": "application/json" }, body: JSON.stringify({ question: "score?" }) });
      assert.equal(response.status, 200); assert.deepEqual(await response.json(), { supported: true, claims: [{ factId: "innings-1.runs", value: 42, text: "India 42/1" }], answer: "India 42/1" });
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
});

type FakeTask = CommentaryJob;
class FakeJobs {
  jobs: FakeTask[];
  published: Array<{ job: CommentaryJob; text: string; source: string }> = [];
  retries: Array<{ id: string; failure: string }> = [];
  reconcileCalls = 0;
  private claimed = new Set<string>();
  constructor(jobs: FakeTask[]) { this.jobs = [...jobs]; }
  async reconcile() { this.reconcileCalls++; }
  async claim() { const next = this.jobs.shift(); if (!next) return null; this.claimed.add(next.id); return next; }
  async publish(job: CommentaryJob, text: string, source: "GEMINI" | "LOCAL_FALLBACK") { this.published.push({ job, text, source }); return null; }
  async retry(job: CommentaryJob, failure: string, max: number) {
    this.retries.push({ id: job.id, failure });
    if (job.attempts < max) this.jobs.push({ ...job, attempts: job.attempts + 1 });
  }
}
const factsForBall = async (_match: string, ballId: string) => ({ seq: Number(ballId.replace("b", "")), facts: [{ factId: "ball.outcome", value: "Four", display: "Four off the bat" }] });

describe("commentary worker isolation and reliability", () => {
  it("processes a bounded number of jobs concurrently and deduplicates via claimed durable jobs", async () => {
    const jobs = new FakeJobs(Array.from({ length: 4 }, (_, index) => ({ id: `j${index}`, matchId: "m", ballId: `b${index + 1}`, attempts: 1 })));
    let active = 0; let maximum = 0;
    const measuredGemini = new GeminiJsonClient("key", "model", 100, (async (input, init) => {
      active++; maximum = Math.max(maximum, active);
      try { await new Promise((resolve) => setTimeout(resolve, 25)); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ factIds: ["ball.outcome"] }) }] } }] }), { status: 200 }); }
      finally { active--; }
    }) as typeof fetch);
    const worker = new CommentaryWorker(jobs as never, { forBall: factsForBall }, measuredGemini, { concurrency: 2, pollMs: 250, maxAttempts: 3 });
    worker.start(); worker.enqueue(); worker.enqueue();
    const deadline = Date.now() + 2000;
    while (jobs.published.length < 4 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    await worker.stop();
    assert.equal(jobs.published.length, 4); assert.equal(maximum, 2); assert.ok(jobs.reconcileCalls >= 1);
    assert.ok(jobs.published.every((row) => row.text === "Four off the bat"));
  });
  it("retries provider failures up to the limit, then emits a grounded fallback", async () => {
    const jobs = new FakeJobs([{ id: "j1", matchId: "m", ballId: "b1", attempts: 1 }]);
    const unavailable = new GeminiJsonClient("key", "model", 100, (async () => new Response("", { status: 503 })) as typeof fetch);
    const worker = new CommentaryWorker(jobs as never, { forBall: factsForBall }, unavailable, { concurrency: 1, pollMs: 250, maxAttempts: 2 });
    worker.start();
    const deadline = Date.now() + 1000;
    while (!jobs.published.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
    await worker.stop();
    assert.equal(jobs.retries.length, 1); assert.equal(jobs.published[0]?.source, "LOCAL_FALLBACK"); assert.equal(jobs.published[0]?.text, "Four off the bat");
  });
});

describe("commentary correction handling", () => {
  it("claims distinct jobs under concurrent worker requests", async () => {
    const available = [
      { id: "j1", matchId: "m", ballId: "b1", attempts: 0 },
      { id: "j2", matchId: "m", ballId: "b2", attempts: 0 },
    ];
    const claimed = new Set<string>();
    const tx = {
      $queryRaw: async () => { const next = available.find((job) => !claimed.has(job.id)); if (!next) return []; claimed.add(next.id); return [next]; },
      aiCommentary: { update: async () => ({}) },
    };
    const db = { $transaction: async (work: (value: typeof tx) => Promise<unknown>) => work(tx) };
    const repository = new PrismaCommentaryRepository(db as never);
    const [first, second] = await Promise.all([repository.claim(), repository.claim()]);
    assert.notEqual(first?.id, second?.id); assert.deepEqual(new Set([first?.id, second?.id]), new Set(["j1", "j2"]));
  });
  it("supersedes old commentary and creates a job for the corrected persisted ball", async () => {
    const published: unknown[] = []; let updated = false; let created = false;
    const db = {
      ball: { findMany: async (args: { where: { correctionOfId?: unknown } }) => args.where.correctionOfId ? [{ correctionOfId: "b1" }] : [{ id: "b2", matchId: "m" }] },
      aiCommentary: {
        findMany: async () => [{ id: "c1", matchId: "m", ballId: "b1", ball: { seq: 1 } }],
        updateMany: async () => { updated = true; return { count: 1 }; },
        createMany: async () => { created = true; return { count: 1 }; },
      },
    };
    const repository = new PrismaCommentaryRepository(db as never, (event) => published.push(event));
    await repository.reconcile();
    assert.equal(updated, true); assert.equal(created, true);
    assert.deepEqual(published, [{ type: "ai_commentary_superseded", matchId: "m", commentaryId: "c1", ballId: "b1", ballSeq: 1 }]);
  });
  it("does not publish a job if a correction committed while generation was in flight", async () => {
    let status = ""; const published: unknown[] = [];
    const tx = {
      ball: { findFirst: async () => ({ id: "b2" }) },
      aiCommentary: { updateMany: async ({ data }: { data: { status: string } }) => { status = data.status; return { count: 1 }; } },
    };
    const db = { $transaction: async (work: (value: typeof tx) => Promise<unknown>) => work(tx) };
    const repository = new PrismaCommentaryRepository(db as never, (event) => published.push(event));
    await repository.publish({ id: "j1", matchId: "m", ballId: "b1", attempts: 1 }, "old text", "GEMINI", 1);
    assert.equal(status, "SUPERSEDED"); assert.equal(published.length, 0);
  });
});
