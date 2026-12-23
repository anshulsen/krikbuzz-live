import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import { DEMO_MATCH_ID, ensureDemoMatch } from "./demo-seed.js";
import { simulateNextDelivery } from "./simulator.js";
import type { CommittedBallEvent } from "./persistence.js";
import type { LeaderboardUpdateEvent } from "../predictions/settlement.js";
import { atSimulatorStage, simulatorErrorDetails } from "./simulator-diagnostics.js";

export type LifecycleResult = { status: "DELIVERY" } | { status: "COMPLETED" };
export type TimerPort = { set(callback: () => void, delayMs: number): unknown; clear(handle: unknown): void };
export type DemoLifecycleDeps = {
  probe(): Promise<void>;
  claim(matchId: string, ownerId: string): Promise<boolean>;
  release(matchId: string, ownerId: string): Promise<void>;
  step(matchId: string): Promise<LifecycleResult>;
  timer: TimerPort;
  log(event: string, details?: Record<string, unknown>): void;
  delayMs: number;
  ownerId: string;
};

export class DemoSimulatorLifecycle {
  private running = false;
  private starting = false;
  private timerHandle: unknown;
  private pending: Promise<void> | null = null;
  private ownsLease = false;
  constructor(private readonly deps: DemoLifecycleDeps) {}
  get isRunning() { return this.running; }

  async start(matchId = DEMO_MATCH_ID): Promise<boolean> {
    if (this.running || this.starting) return false;
    this.starting = true;
    try { return await this.startOnce(matchId); }
    finally { this.starting = false; }
  }

  private async startOnce(matchId: string): Promise<boolean> {
    try { await this.deps.probe(); }
    catch (error) {
      this.deps.log("demo-simulator-database-unavailable", { error: safeError(error) });
      return false;
    }
    let claimed = false;
    try { claimed = await this.deps.claim(matchId, this.deps.ownerId); }
    catch (error) {
      this.deps.log("demo-simulator-ownership-check-failed", { error: safeError(error) });
      return false;
    }
    if (!claimed) {
      this.deps.log("demo-simulator-owned-by-another-instance", { matchId });
      return false;
    }
    this.ownsLease = true;
    this.running = true;
    this.deps.log("demo-simulator-started", { matchId });
    this.schedule(matchId);
    return true;
  }

  async stop(reason = "shutdown", matchId = DEMO_MATCH_ID): Promise<void> {
    const wasRunning = this.running;
    if (this.timerHandle !== undefined) this.deps.timer.clear(this.timerHandle);
    this.timerHandle = undefined;
    this.running = false;
    await this.pending;
    await this.release(matchId, reason);
    if (wasRunning) this.deps.log("demo-simulator-stopped", { matchId, reason });
  }

  private schedule(matchId: string) {
    this.timerHandle = this.deps.timer.set(() => {
      if (!this.running) return;
      this.pending = this.runTick(matchId).finally(() => { this.pending = null; });
    }, this.deps.delayMs);
  }

  private async runTick(matchId: string) {
    if (!this.running) return;
    try {
      // Renew the database lease before each event. The same atomic claim also detects lost ownership.
      if (!await atSimulatorStage("lease-renewal", () => this.deps.claim(matchId, this.deps.ownerId))) {
        await this.finish("ownership-lost", matchId);
        return;
      }
      const result = await this.deps.step(matchId);
      if (!this.running) return;
      if (result.status === "COMPLETED") {
        await this.finish("match-completed", matchId);
        return;
      }
      this.schedule(matchId);
    } catch (error) {
      this.deps.log("demo-simulator-tick-failed", { matchId, error: simulatorErrorDetails(error) });
      await this.finish("error", matchId);
    }
  }

  private async finish(reason: string, matchId: string) {
    if (this.timerHandle !== undefined) this.deps.timer.clear(this.timerHandle);
    this.timerHandle = undefined;
    const wasRunning = this.running;
    this.running = false;
    await this.release(matchId, reason);
    if (wasRunning) this.deps.log("demo-simulator-stopped", { matchId, reason });
  }

  private async release(matchId: string, reason: string) {
    if (!this.ownsLease) return;
    this.ownsLease = false;
    try { await this.deps.release(matchId, this.deps.ownerId); }
    catch (error) { this.deps.log("demo-simulator-release-failed", { matchId, reason, error: safeError(error) }); }
  }
}

function safeError(error: unknown) {
  return simulatorErrorDetails(error);
}

export function createDemoLifecycle(db: PrismaClient, delayMs: number, publish?: (event: CommittedBallEvent | LeaderboardUpdateEvent) => void, log = (event: string, details?: Record<string, unknown>) => console.info(event, details ?? {})) {
  const ownerId = randomUUID();
  return new DemoSimulatorLifecycle({
    probe: async () => { await db.$queryRaw`SELECT 1`; },
    claim: async (matchId, owner) => {
      const changed = await db.$executeRawUnsafe(
        'INSERT INTO "SimulatorLease" ("matchId", "ownerId", "leaseUntil", "updatedAt") VALUES ($1, $2, NOW() + INTERVAL \'15 seconds\', NOW()) ON CONFLICT ("matchId") DO UPDATE SET "ownerId" = EXCLUDED."ownerId", "leaseUntil" = EXCLUDED."leaseUntil", "updatedAt" = NOW() WHERE "SimulatorLease"."ownerId" = $2 OR "SimulatorLease"."leaseUntil" <= NOW()',
        matchId, owner,
      );
      return changed === 1;
    },
    release: async (matchId, owner) => { await db.$executeRaw`DELETE FROM "SimulatorLease" WHERE "matchId" = ${matchId} AND "ownerId" = ${owner}`; },
    step: async (matchId) => {
      const result = await simulateNextDelivery(db, matchId, Math.random, ownerId, (event) => publish?.(event), (event) => publish?.(event));
      return { status: result.status };
    },
    timer: { set: (callback, delay) => setTimeout(callback, delay), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
    log, delayMs, ownerId,
  });
}

export async function initializeDemoInfrastructure(db: PrismaClient, lifecycle: DemoSimulatorLifecycle) {
  await db.$queryRaw`SELECT 1`;
  const seeded = await ensureDemoMatch(db);
  const started = await lifecycle.start(seeded.match.id);
  return { ...seeded, started };
}
