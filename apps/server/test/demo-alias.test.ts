import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { describe, it } from "node:test";
import express from "express";
import { createDemoAliasMiddleware } from "../src/realtime/demo-alias.js";

describe("stable demo HTTP alias", () => {
  it("resolves match-scoped demo requests to the current cycle and preserves query strings", async () => {
    const app = express();
    app.use("/api", createDemoAliasMiddleware(async () => "krikbuzz-demo-c-abc123"));
    app.get("/api/matches/:id/balls", (request, response) => response.json({ id: request.params.id, since: request.query.since }));
    const server: Server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const response = await fetch(`http://127.0.0.1:${port}/api/matches/demo/balls?since=12`);
      assert.deepEqual(await response.json(), { id: "krikbuzz-demo-c-abc123", since: "12" });
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
});
