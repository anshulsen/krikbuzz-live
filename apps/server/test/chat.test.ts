import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import { SignJWT } from "jose";
import { createChatRouter } from "../src/routes/chat.js";
import { ChatRequestError, PrismaChatRepository, type ChatMessageEvent } from "../src/chat/repository.js";
import { GeminiChatModerator, moderateLocally, type ChatModerator, type ModerationResult } from "../src/chat/moderation.js";

const secret = "m5-test-only-secret-32-characters-long";
const key = new TextEncoder().encode(secret);
async function token(role: "FAN" | "ADMIN", id = `${role.toLowerCase()}-1`) {
  return new SignJWT({ role }).setProtectedHeader({ alg: "HS256" }).setSubject(id).setIssuer("krikbuzz-live").setAudience("krikbuzz-live-api").setExpirationTime("1h").sign(key);
}
const makeMessage = (id: string, matchId: string, userId: string, text: string): ChatMessageEvent["message"] => ({ id, user: { id: userId, displayName: userId }, text, createdAt: new Date(Date.now() + Number(id.slice(1))) });

class MemoryChat {
  matches = new Set(["m1", "m2"]);
  rows: Array<{ matchId: string; userId: string; message: ChatMessageEvent["message"] }> = [];
  published: ChatMessageEvent[] = [];
  reservations = new Map<string, { userId: string; matchId: string; createdAt: number }>();
  private tail: Promise<void> = Promise.resolve();
  async matchExists(matchId: string) { return this.matches.has(matchId); }
  async reserve(input: { userId: string; matchId: string }) {
    const previous = this.tail; let unlock!: () => void; this.tail = new Promise<void>((resolve) => { unlock = resolve; }); await previous;
    try {
      if (!this.matches.has(input.matchId)) throw new ChatRequestError("MATCH_NOT_FOUND");
      const count = [...this.reservations.values()].filter((row) => row.userId === input.userId && row.matchId === input.matchId && Date.now() - row.createdAt < 10_000).length;
      if (count >= 5) throw new ChatRequestError("RATE_LIMITED");
      const id = `r${this.reservations.size + 1}`; this.reservations.set(id, { userId: input.userId, matchId: input.matchId, createdAt: Date.now() }); return id;
    } finally { unlock(); }
  }
  async finalize(input: { reservationId: string; userId: string; matchId: string; text: string; approved: boolean; category: ModerationResult["category"] }) {
    const reservation = this.reservations.get(input.reservationId);
    if (!reservation || reservation.userId !== input.userId || reservation.matchId !== input.matchId) throw new ChatRequestError("RESERVATION_NOT_FOUND");
      const message = makeMessage(`c${this.rows.length + 1}`, input.matchId, input.userId, input.approved ? input.text : "[removed by moderation]");
      this.rows.push({ matchId: input.matchId, userId: input.userId, message });
      if (input.approved) this.published.push({ type: "chat_message", matchId: input.matchId, message });
      return input.approved ? { approved: true as const, message } : { approved: false as const };
  }
  async history(matchId: string, limit: number, cursor?: string) {
    if (!this.matches.has(matchId)) return null;
    const all = this.rows.filter((row) => row.matchId === matchId && !row.message.text.startsWith("[removed")).map((row) => row.message).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const before = cursor ? all.filter((message) => message.id === cursor)[0]?.createdAt : undefined;
    if (cursor && !before) throw new ChatRequestError("CURSOR_INVALID");
    const eligible = before ? all.filter((message) => message.createdAt < before) : all;
    const page = eligible.slice(-limit);
    return { messages: page, nextCursor: eligible.length > limit ? page[0]?.id ?? null : null };
  }
}

async function startApi(repository = new MemoryChat(), moderator: ChatModerator = { moderate: async () => ({ approved: true, category: "NONE", source: "local_fallback" }) }) {
  const app = express(); app.use(express.json()); app.use("/api", createChatRouter(repository, moderator, secret));
  const server: Server = createServer(app); await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return { repository, request: async (path: string, role?: "FAN" | "ADMIN", id?: string, body?: unknown) => fetch(`http://127.0.0.1:${address.port}${path}`, { method: body === undefined ? "GET" : "POST", headers: { ...(role ? { authorization: `Bearer ${await token(role, id)}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("fan chat API", () => {
  it("persists approved messages and returns them, with authentication and FAN role enforced", async () => {
    const api = await startApi();
    try {
      assert.equal((await api.request("/api/matches/m1/chat", undefined, undefined, { text: "What a shot!" })).status, 401);
      assert.equal((await api.request("/api/matches/m1/chat", "ADMIN", undefined, { text: "What a shot!" })).status, 403);
      const response = await api.request("/api/matches/m1/chat", "FAN", "f1", { text: "What a shot!" });
      assert.equal(response.status, 201); assert.equal(api.repository.rows.length, 1); assert.equal(api.repository.published.length, 1);
      assert.equal(api.repository.published[0].message.text, "What a shot!");
    } finally { await api.close(); }
  });
  it("rejects invalid, oversized, abusive, and unknown-match messages without exposing rejected text", async () => {
    const moderator: ChatModerator = { moderate: async (text) => text === "abuse" ? { approved: false, category: "ABUSE", source: "ai" } : { approved: true, category: "NONE", source: "ai" } };
    const api = await startApi(new MemoryChat(), moderator);
    try {
      assert.equal((await api.request("/api/matches/m1/chat", "FAN", "f1", { text: " " })).status, 400);
      assert.equal((await api.request("/api/matches/m1/chat", "FAN", "f1", { text: "x".repeat(301) })).status, 400);
      assert.equal((await api.request("/api/matches/missing/chat", "FAN", "f1", { text: "hello" })).status, 404);
      const rejected = await api.request("/api/matches/m1/chat", "FAN", "f1", { text: "abuse" });
      assert.equal(rejected.status, 422); assert.equal(JSON.stringify(await rejected.json()).includes("abuse"), false);
      assert.equal(api.repository.published.length, 0);
    } finally { await api.close(); }
  });
  it("enforces the rolling limit atomically for sequential and concurrent requests", async () => {
    let moderationCalls = 0;
    const api = await startApi(new MemoryChat(), { moderate: async () => { moderationCalls++; return { approved: true, category: "NONE", source: "local_fallback" }; } });
    try {
      for (let i = 0; i < 5; i++) assert.equal((await api.request("/api/matches/m1/chat", "FAN", "f1", { text: `message ${i}` })).status, 201);
      assert.equal((await api.request("/api/matches/m1/chat", "FAN", "f1", { text: "sixth" })).status, 429);
      assert.equal(moderationCalls, 5);
      for (let i = 0; i < 5; i++) assert.equal((await api.request("/api/matches/m2/chat", "FAN", "f1", { text: `other match ${i}` })).status, 201);
      assert.equal((await api.request("/api/matches/m1/chat", "FAN", "f1", { text: "still limited here" })).status, 429);
    } finally { await api.close(); }
    const concurrent = await startApi();
    try {
      const responses = await Promise.all(Array.from({ length: 10 }, (_, index) => concurrent.request("/api/matches/m1/chat", "FAN", "f2", { text: `message ${index}` })));
      assert.equal(responses.filter((response) => response.status === 201).length, 5);
      assert.equal(responses.filter((response) => response.status === 429).length, 5);
    } finally { await concurrent.close(); }
  });
  it("isolates and paginates chronological history for disconnected viewers", async () => {
    const api = await startApi();
    try {
      for (let i = 0; i < 3; i++) await api.request("/api/matches/m1/chat", "FAN", `f${i}`, { text: `one-${i}` });
      await api.request("/api/matches/m2/chat", "FAN", "other", { text: "other match" });
      const response = await api.request("/api/matches/m1/chat?limit=2");
      const page = await response.json() as { messages: Array<{ text: string }>; nextCursor: string };
      assert.deepEqual(page.messages.map((row) => row.text), ["one-1", "one-2"]); assert.ok(page.nextCursor);
      const previous = await api.request(`/api/matches/m1/chat?limit=2&cursor=${page.nextCursor}`);
      assert.deepEqual(((await previous.json()) as { messages: Array<{ text: string }> }).messages.map((row) => row.text), ["one-0"]);
    } finally { await api.close(); }
  });
});

describe("chat moderation", () => {
  it("allows normal cricket banter and blocks direct English and Hinglish insults", () => {
    assert.equal(moderateLocally("That bowler murdered the ball, what a killer shot").approved, true);
    assert.equal(moderateLocally("this bowling is trash").approved, true);
    assert.equal(moderateLocally("I will kill you after the match").category, "THREAT");
    assert.equal(moderateLocally("you are a fucking worthless idiot").category, "ABUSE");
    assert.equal(moderateLocally("you idiot").category, "ABUSE");
    assert.equal(moderateLocally("tum bewakoof ho").category, "ABUSE");
  });
  it("returns 422 for the documented direct insult without Gemini", async () => {
    const api = await startApi(new MemoryChat(), new GeminiChatModerator(undefined, "test-model", 100));
    try {
      const response = await api.request("/api/matches/m1/chat", "FAN", "f1", { text: "you idiot" });
      assert.equal(response.status, 422);
      assert.deepEqual(await response.json(), { error: { code: "MESSAGE_REJECTED", message: "This message was rejected by moderation" } });
    } finally { await api.close(); }
  });
  it("uses a conservative local fallback when Gemini times out", async () => {
    const timeoutFetch = (async () => { const error = new Error("timeout"); error.name = "TimeoutError"; throw error; }) as typeof fetch;
    const moderator = new GeminiChatModerator("test-key", "test-model", 250, timeoutFetch);
    assert.equal((await moderator.moderate("I will kill you")).approved, false);
    assert.equal((await moderator.moderate("What a killer shot")).approved, true);
  });
});

describe("chat persistence boundary", () => {
  it("scopes the atomic rate-limit query by both user and match", async () => {
    let query = ""; let values: unknown[] = [];
    const tx = {
      match: { findUnique: async () => ({ id: "m2" }) },
      $queryRaw: async (parts: TemplateStringsArray, ...parameters: unknown[]) => { query = parts.join("?"); values = parameters; return [{ count: 0 }]; },
      chatMessage: { create: async () => ({ id: "reservation" }) },
    };
    const db = { $transaction: async (work: (value: typeof tx) => Promise<unknown>) => work(tx) };
    await new PrismaChatRepository(db as never).reserve({ userId: "fan-1", matchId: "m2" });
    assert.match(query, /"userId" = \?.*"matchId" = \?/);
    assert.ok(values.includes("fan-1")); assert.ok(values.includes("m2"));
  });
  it("broadcasts only after commit and stores rejected outcomes with redacted content", async () => {
    let committed = false; let savedText = ""; const published: ChatMessageEvent[] = [];
    const records = new Map<string, { id: string; matchId: string; userId: string; text: string; moderationStatus: string; moderationCategory: string | null; createdAt: Date }>();
    const tx = {
      match: { findUnique: async () => ({ id: "m1" }) },
      $queryRaw: async () => [{ id: "f1", count: 0 }],
      chatMessage: {
        create: async ({ data }: { data: { text: string; moderationStatus: string; moderationCategory: string | null; matchId: string; userId: string } }) => { const row = { ...data, id: `c${records.size + 1}`, createdAt: new Date() }; records.set(row.id, row); savedText = data.text; return { id: row.id }; },
        updateMany: async ({ where, data }: { where: { id: string }; data: { text: string; moderationStatus: string; moderationCategory: string | null } }) => { const row = records.get(where.id); if (!row) return { count: 0 }; Object.assign(row, data); savedText = data.text; return { count: 1 }; },
        findUnique: async ({ where }: { where: { id: string } }) => { const row = records.get(where.id); return row ? { ...row, user: { id: row.userId, name: "Fan" } } : null; },
      },
    };
    const db = { $transaction: async (work: (value: typeof tx) => Promise<unknown>) => { const result = await work(tx); committed = true; return result; } };
    const repository = new PrismaChatRepository(db as never, (event) => { assert.equal(committed, true); published.push(event); });
    await repository.submit({ userId: "f1", matchId: "m1", text: "Great shot", approved: true, category: "NONE" });
    assert.equal(published.length, 1); assert.equal(savedText, "Great shot");
    committed = false;
    const rejected = await repository.submit({ userId: "f1", matchId: "m1", text: "private rejected text", approved: false, category: "ABUSE" });
    assert.equal(rejected.approved, false); assert.equal(savedText, "[removed by moderation]"); assert.equal(published.length, 1);
  });
});
