import { env } from "./config/env.js";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import type { AuthRepository, UserRecord } from "./auth/types.js";
import { prisma } from "./lib/prisma.js";
import { createAuthRouter } from "./routes/auth.js";

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());

const authRepository: AuthRepository = {
  findByEmail: (email) => prisma.user.findUnique({ where: { email } }) as Promise<UserRecord | null>,
  create: (input) => prisma.user.create({ data: input }) as Promise<UserRecord>,
};

app.use("/api/auth", createAuthRouter(authRepository, env.JWT_SECRET));

app.get("/api/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.get("/api/health/db", async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.status(200).json({ status: "ok", database: "connected" });
  } catch (error) {
    const databaseError = error as { name?: string; code?: string };
    const message = error instanceof Error ? error.message : "";
    const category = /ECONNREFUSED|connection refused|P1001|ETIMEDOUT|Can't reach database server|timed out/i.test(message)
      ? "network-or-host-unreachable"
      : /authentication failed|P1000/i.test(message)
        ? "authentication-rejected"
        : /does not exist|P1003/i.test(message)
          ? "database-not-found"
          : "initialization-failed";
    console.error("Database health check failed", {
      name: databaseError.name ?? "UnknownError",
      code: databaseError.code ?? "none",
      category,
    });
    response.status(503).json({ status: "error", database: "unavailable" });
  }
});

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  if (error instanceof SyntaxError && "body" in error) {
    return response.status(400).json({ error: { message: "Malformed JSON", code: "INVALID_JSON" } });
  }
  console.error("Unhandled request error", { name: error instanceof Error ? error.name : "UnknownError" });
  return response.status(500).json({ error: { message: "Internal server error", code: "INTERNAL_ERROR" } });
});

const server = app.listen(env.PORT, () => {
  console.log(`Krikbuzz API listening on port ${env.PORT}`);
});

const shutdown = () => {
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

export { app };
