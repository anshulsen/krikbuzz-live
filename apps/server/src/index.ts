import { env } from "./config/env.js";
import cors from "cors";
import { corsOptions } from "./config/cors.js";
import express from "express";
import helmet from "helmet";
import { createServer } from "node:http";
import type { AuthRepository, UserRecord } from "./auth/types.js";
import { prisma } from "./lib/prisma.js";
import { prismaErrorDetails, prismaRuntimeMetadata } from "./lib/prisma-diagnostics.js";
import { Prisma } from "./generated/prisma/client.js";
import { createAuthRouter } from "./routes/auth.js";
import { createDemoLifecycle, initializeDemoInfrastructure } from "./cricket/demo-lifecycle.js";
import { createMatchesRouter } from "./routes/matches.js";
import { PrismaMatchData } from "./realtime/match-data.js";
import { createDemoAliasMiddleware } from "./realtime/demo-alias.js";
import { MatchHub } from "./realtime/match-hub.js";
import { installMatchWebSocket } from "./realtime/websocket.js";
import { PrismaPredictionRepository } from "./predictions/repository.js";
import { createPredictionsRouter } from "./routes/predictions.js";
import { PrismaChatRepository } from "./chat/repository.js";
import { GeminiChatModerator } from "./chat/moderation.js";
import { createChatRouter } from "./routes/chat.js";
import { GeminiJsonClient } from "./ai/gemini.js";
import { AskMatchService } from "./ai/ask.js";
import { PrismaCommentaryRepository } from "./ai/commentary-repository.js";
import { CommentaryWorker } from "./ai/commentary-worker.js";
import { createAiRouter } from "./routes/ai.js";
import { PrismaAiFacts } from "./ai/facts.js";
import { PrismaDiscoveryRepository } from "./discovery/repository.js";
import { createDiscoveryRouter } from "./routes/discovery.js";

const app = express();

app.use(helmet());
app.use(cors(corsOptions(env.CORS_ORIGINS, env.NODE_ENV)));
app.use(express.json());

const authRepository: AuthRepository = {
  findByEmail: (email) => prisma.user.findUnique({ where: { email } }) as Promise<UserRecord | null>,
  create: (input) => prisma.user.create({ data: input }) as Promise<UserRecord>,
};

app.use("/api/auth", createAuthRouter(authRepository, env.JWT_SECRET));
const matchData = new PrismaMatchData(prisma);
const matchHub = new MatchHub(matchData);
app.use("/api", createDemoAliasMiddleware(() => matchData.resolveMatchId("demo")));
const demoLifecycle = createDemoLifecycle(prisma, env.DEMO_DELIVERY_DELAY_MS, (event) => {
  matchHub.publish(event);
  commentaryWorker.enqueue();
});
app.use("/api/matches", createMatchesRouter(matchData, { jwtSecret: env.JWT_SECRET, simulateOnce: (matchId) => demoLifecycle.simulateOnce(matchId) }));
app.use("/api", createDiscoveryRouter(new PrismaDiscoveryRepository(prisma)));
app.use("/api", createPredictionsRouter(new PrismaPredictionRepository(prisma), env.JWT_SECRET));
const chatRepository = new PrismaChatRepository(prisma, (event) => matchHub.publish(event));
const chatModerator = new GeminiChatModerator(env.GEMINI_API_KEY, env.GEMINI_MODERATION_MODEL, env.AI_MODERATION_TIMEOUT_MS);
app.use("/api", createChatRouter(chatRepository, chatModerator, env.JWT_SECRET));
const gemini = new GeminiJsonClient(env.GEMINI_API_KEY, env.GEMINI_MODERATION_MODEL, env.AI_MODERATION_TIMEOUT_MS);
const commentaryRepository = new PrismaCommentaryRepository(prisma, (event) => matchHub.publish(event));
const aiFacts = new PrismaAiFacts(prisma);
const commentaryWorker = new CommentaryWorker(commentaryRepository, aiFacts, gemini, {
  concurrency: env.AI_COMMENTARY_CONCURRENCY,
  pollMs: env.AI_COMMENTARY_POLL_MS,
  maxAttempts: env.AI_COMMENTARY_MAX_ATTEMPTS,
});
app.use("/api", createAiRouter(new AskMatchService(aiFacts, gemini), commentaryRepository, env.JWT_SECRET));

app.get("/api/health", (_request, response) => {
  response.status(200).json({ status: "ok" });
});

app.get("/api/health/db", async (_request, response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    response.status(200).json({ status: "ok", database: "connected" });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const category = /ECONNREFUSED|connection refused|P1001|ETIMEDOUT|Can't reach database server|timed out/i.test(message)
      ? "network-or-host-unreachable"
      : /authentication failed|P1000/i.test(message)
        ? "authentication-rejected"
        : /does not exist|P1003/i.test(message)
          ? "database-not-found"
          : "initialization-failed";
    console.error("Database health check failed", {
      ...prismaErrorDetails(error),
      category,
      nodeVersion: process.version,
      prismaClientVersion: Prisma.prismaVersion.client,
      engineType: "library",
      engineResolution: process.env.PRISMA_QUERY_ENGINE_LIBRARY ?? "Prisma generated-client default resolution",
      runtimeMetadata: prismaRuntimeMetadata(),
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

const server = createServer(app);
const matchWebSocket = installMatchWebSocket(server, matchData, matchHub, { allowedOrigins: env.CORS_ORIGINS, environment: env.NODE_ENV });
let activeDemoLifecycle: ReturnType<typeof createDemoLifecycle> | undefined;
let demoBootstrapTimer: ReturnType<typeof setTimeout> | undefined;
let shuttingDown = false;
server.listen(env.PORT, () => {
  console.log(`Krikbuzz API listening on port ${env.PORT}`);
  commentaryWorker.start();
  const initializeDemo = () => {
    void initializeDemoInfrastructure(prisma, demoLifecycle).then(({ match, created, started }) => {
      console.info("Demo match infrastructure ready", { matchId: match.id, created, simulatorStarted: started });
    }).catch((error) => {
      console.error("Demo match infrastructure initialization failed", {
        ...prismaErrorDetails(error), nodeVersion: process.version,
        prismaClientVersion: Prisma.prismaVersion.client, engineType: "library",
        engineResolution: process.env.PRISMA_QUERY_ENGINE_LIBRARY ?? "Prisma generated-client default resolution",
        runtimeMetadata: prismaRuntimeMetadata(),
      });
      if (!shuttingDown && demoBootstrapTimer === undefined) {
        demoBootstrapTimer = setTimeout(() => {
          demoBootstrapTimer = undefined;
          initializeDemo();
        }, Math.min(env.DEMO_DELIVERY_DELAY_MS, 3_000));
        demoBootstrapTimer.unref();
      }
    });
  };
  initializeDemo();
  activeDemoLifecycle = demoLifecycle;
});

const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  if (demoBootstrapTimer !== undefined) clearTimeout(demoBootstrapTimer);
  demoBootstrapTimer = undefined;
  matchWebSocket.close();
  server.close(() => {
    void (async () => {
      await activeDemoLifecycle?.stop("shutdown");
      await commentaryWorker.stop();
      await prisma.$disconnect();
    })().finally(() => process.exit(0));
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

export { app };
