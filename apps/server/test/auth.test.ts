import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, before, describe, it } from "node:test";
import express from "express";
import { SignJWT } from "jose";
import { requireAuth, requireRole } from "../src/middleware/auth.js";
import { createAuthRouter } from "../src/routes/auth.js";
import type { AuthRepository, UserRecord } from "../src/auth/types.js";

const secret = "test-only-secret-32-characters-long";
const key = new TextEncoder().encode(secret);

class MemoryUsers implements AuthRepository {
  private users = new Map<string, UserRecord>();

  async findByEmail(email: string) {
    return this.users.get(email) ?? null;
  }

  async create(input: Pick<UserRecord, "name" | "email" | "passwordHash">) {
    if (this.users.has(input.email)) throw { code: "P2002" };
    const now = new Date();
    const user: UserRecord = {
      id: `user_${this.users.size + 1}`,
      ...input,
      role: "FAN",
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.email, user);
    return user;
  }
}

async function startTestServer(repository = new MemoryUsers()) {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", createAuthRouter(repository, secret));
  app.get("/admin", requireAuth(secret), requireRole("ADMIN"), (_request, response) => {
    response.json({ allowed: true });
  });
  const server: Server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return {
    repository,
    request: (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${address.port}${path}`, init),
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}

describe("authentication API", () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;

  before(async () => { server = await startTestServer(); });
  after(async () => { await server.close(); });

  it("signs up a fan and returns a safe user object", async () => {
    const response = await server.request("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "  Casey Fan ", email: "CASEY@example.com", password: "secure-pass-123" }),
    });
    const payload = await response.json() as { token: string; user: UserRecord };

    assert.equal(response.status, 201);
    assert.ok(payload.token);
    assert.equal(payload.user.name, "Casey Fan");
    assert.equal(payload.user.email, "casey@example.com");
    assert.equal(payload.user.role, "FAN");
    assert.equal("passwordHash" in payload.user, false);
  });

  it("rejects duplicate email with 409", async () => {
    const body = JSON.stringify({ name: "Casey", email: "same@example.com", password: "secure-pass-123" });
    const request = () => server.request("/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" }, body,
    });
    assert.equal((await request()).status, 201);
    assert.equal((await request()).status, 409);
  });

  it("rejects invalid signup input", async () => {
    const response = await server.request("/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "", email: "not-an-email", password: "short" }),
    });
    assert.equal(response.status, 400);
  });

  it("stores a bcrypt hash instead of the submitted password", async () => {
    const repository = new MemoryUsers();
    const isolated = await startTestServer(repository);
    try {
      await isolated.request("/api/auth/signup", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "Hashed Fan", email: "hash@example.com", password: "secure-pass-123" }),
      });
      const stored = await repository.findByEmail("hash@example.com");
      assert.ok(stored);
      assert.notEqual(stored.passwordHash, "secure-pass-123");
      assert.match(stored.passwordHash, /^\$2[aby]\$/);
    } finally {
      await isolated.close();
    }
  });

  it("does not permit public signup to choose ADMIN", async () => {
    const response = await server.request("/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Admin", email: "admin@example.com", password: "secure-pass-123", role: "ADMIN" }),
    });
    assert.equal(response.status, 400);
    assert.equal(await server.repository.findByEmail("admin@example.com"), null);
  });

  it("logs in with valid credentials", async () => {
    await server.request("/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Login Fan", email: "login@example.com", password: "secure-pass-123" }),
    });
    const response = await server.request("/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "LOGIN@example.com", password: "secure-pass-123" }),
    });
    const payload = await response.json() as { token: string; user: UserRecord };
    assert.equal(response.status, 200);
    assert.ok(payload.token);
    assert.equal(payload.user.email, "login@example.com");
    assert.equal("passwordHash" in payload.user, false);
  });

  it("returns the same generic login error for a wrong password and unknown email", async () => {
    await server.request("/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Known", email: "known@example.com", password: "secure-pass-123" }),
    });
    const login = (email: string, password: string) => server.request("/api/auth/login", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password }),
    });
    const wrongPassword = await login("known@example.com", "wrong-password");
    const unknownEmail = await login("unknown@example.com", "wrong-password");
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.deepEqual(await wrongPassword.json(), await unknownEmail.json());
  });
});

describe("authentication and role middleware", () => {
  let server: Awaited<ReturnType<typeof startTestServer>>;
  before(async () => { server = await startTestServer(); });
  after(async () => { await server.close(); });

  it("rejects a missing Bearer token", async () => {
    assert.equal((await server.request("/admin")).status, 401);
  });

  it("rejects an invalid JWT", async () => {
    const response = await server.request("/admin", { headers: { authorization: "Bearer invalid.token.value" } });
    assert.equal(response.status, 401);
  });

  it("rejects an expired JWT", async () => {
    const token = await new SignJWT({ role: "ADMIN" }).setProtectedHeader({ alg: "HS256" })
      .setSubject("expired-user").setIssuer("krikbuzz-live").setAudience("krikbuzz-live-api")
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60).sign(key);
    const response = await server.request("/admin", { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 401);
  });

  it("denies FAN access to an ADMIN-only route", async () => {
    const token = await new SignJWT({ role: "FAN" }).setProtectedHeader({ alg: "HS256" })
      .setSubject("fan-user").setIssuer("krikbuzz-live").setAudience("krikbuzz-live-api")
      .setExpirationTime("1h").sign(key);
    const response = await server.request("/admin", { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 403);
  });

  it("allows ADMIN access to an ADMIN-only route", async () => {
    const token = await new SignJWT({ role: "ADMIN" }).setProtectedHeader({ alg: "HS256" })
      .setSubject("admin-user").setIssuer("krikbuzz-live").setAudience("krikbuzz-live-api")
      .setExpirationTime("1h").sign(key);
    const response = await server.request("/admin", { headers: { authorization: `Bearer ${token}` } });
    assert.equal(response.status, 200);
  });
});
