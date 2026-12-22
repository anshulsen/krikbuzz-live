import { env } from "./config/env.js";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { prisma } from "./lib/prisma.js";

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());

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
    const category = /ECONNREFUSED|ETIMEDOUT|Can't reach database server|timed out/i.test(message)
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
