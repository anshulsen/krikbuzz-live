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
  nextCycle?(completedMatchId: string): Promise<string>;
  timer: TimerPort;
  log(event: string, details?: Record<string, unknown>): void;
  delayMs: number;
  ownerId: string;
};

export class DemoSimulatorLifecycle {
  private running = false;
  private starting = false;
  private stopped = false;
  private timerHandle: unknown;
  private pending: Promise<void> | null = null;
  private ownsLease = false;
  private retryTimerHandle: unknown;
  private activeLeaseId = DEMO_MATCH_ID;
  private activeMatchId = DEMO_MATCH_ID;
  private readonly deliveryDelayMs: number;
  constructor(private readonly deps: DemoLifecycleDeps) {
    this.deliveryDelayMs = Math.max(1, Math.min(deps.delayMs, 3_000));
  }
  get isRunning() { return this.running; }

  async start(matchId = DEMO_MATCH_ID, leaseId = DEMO_MATCH_ID): Promise<boolean> {
    if (this.stopped || this.running || this.starting) return false;
    this.starting = true;
    let started = false;
    try { started = await this.startOnce(matchId, leaseId); }
    finally { this.starting = false; }
    if (!started) this.scheduleStartRetry(matchId, leaseId);
    return started;
  }

  private async startOnce(matchId: string, leaseId: string): Promise<boolean> {
    try { await this.deps.probe(); }
    catch (error) {
      this.deps.log("demo-simulator-database-unavailable", { error: safeError(error) });
      return false;
    }
    let claimed = false;
    try { claimed = await this.deps.claim(leaseId, this.deps.ownerId); }
    catch (error) {
      this.deps.log("demo-simulator-ownership-check-failed", { error: safeError(error) });
      return false;
    }
    if (!claimed) {
      this.deps.log("demo-simulator-owned-by-another-instance", { matchId });
      return false;
    }
    if (this.stopped) {
      try { await this.deps.release(leaseId, this.deps.ownerId); } catch { /* Shutdown is already in progress. */ }
      return false;
    }
    this.ownsLease = true;
    this.activeLeaseId = leaseId;
    this.activeMatchId = matchId;
    this.running = true;
    this.deps.log("demo-simulator-started", { matchId });
    this.schedule(matchId);
    return true;
  }

  async stop(reason = "shutdown", matchId = DEMO_MATCH_ID): Promise<void> {
    this.stopped = true;
    const wasRunning = this.running;
    if (this.timerHandle !== undefined) this.deps.timer.clear(this.timerHandle);
    this.timerHandle = undefined;
    this.running = false;
    if (this.retryTimerHandle !== undefined) this.deps.timer.clear(this.retryTimerHandle);
    this.retryTimerHandle = undefined;
    await this.pending;
    await this.release(this.activeLeaseId, reason);
    if (wasRunning) this.deps.log("demo-simulator-stopped", { matchId, reason });
  }

  /** Requests one immediate tick through the active lease owner and existing scoring path. */
  async simulateOnce(matchId: string): Promise<boolean> {
    if (!this.running || matchId !== this.activeMatchId) return false;
    if (this.pending) await this.pending;
    if (!this.running || matchId !== this.activeMatchId) return false;
    if (this.timerHandle !== undefined) this.deps.timer.clear(this.timerHandle);
    this.timerHandle = undefined;
    const task = this.runTick(matchId, Date.now());
    this.pending = task;
    await task.finally(() => { if (this.pending === task) this.pending = null; });
    return true;
  }

  private schedule(matchId: string, delayMs = this.deliveryDelayMs) {
    this.timerHandle = this.deps.timer.set(() => {
      if (!this.running) return;
      this.pending = this.runTick(matchId, Date.now()).finally(() => { this.pending = null; });
    }, delayMs);
  }

  private async runTick(matchId: string, tickStartedAt: number) {
    if (!this.running) return;
    try {
      // Renew the database lease before each event. The same atomic claim also detects lost ownership.
      if (!await atSimulatorStage("lease-renewal", () => this.deps.claim(this.activeLeaseId, this.deps.ownerId))) {
        await this.finish("ownership-lost", matchId);
        return;
      }
      const result = await this.deps.step(matchId);
      if (!this.running) return;
      if (result.status === "COMPLETED") {
        if (!this.deps.nextCycle) {
          await this.finish("match-completed", matchId);
          return;
        }
        try {
          const nextMatchId = await this.deps.nextCycle(matchId);
          this.activeMatchId = nextMatchId;
          this.deps.log("demo-simulator-cycle-started", { previousMatchId: matchId, matchId: nextMatchId });
          if (this.running) this.schedule(nextMatchId, this.nextDelay(tickStartedAt));
        } catch (error) {
          this.deps.log("demo-simulator-cycle-start-failed", { matchId, error: simulatorErrorDetails(error) });
          if (this.running) this.schedule(matchId, this.nextDelay(tickStartedAt));
        }
        return;
      }
      this.schedule(matchId, this.nextDelay(tickStartedAt));
    } catch (error) {
      this.deps.log("demo-simulator-tick-failed", { matchId, error: simulatorErrorDetails(error) });
      // Keep the coordinator lease and retry after transient database/provider failures.
      if (this.running) this.schedule(matchId, this.nextDelay(tickStartedAt));
    }
  }

  private nextDelay(tickStartedAt: number) {
    return Math.max(0, this.deliveryDelayMs - (Date.now() - tickStartedAt));
  }

  private async finish(reason: string, matchId: string) {
    if (this.timerHandle !== undefined) this.deps.timer.clear(this.timerHandle);
    this.timerHandle = undefined;
    const wasRunning = this.running;
    this.running = false;
    await this.release(this.activeLeaseId, reason);
    if (wasRunning) this.deps.log("demo-simulator-stopped", { matchId, reason });
    if (reason === "ownership-lost") this.scheduleStartRetry(matchId, this.activeLeaseId);
  }

  private scheduleStartRetry(matchId: string, leaseId: string) {
    if (this.stopped || this.running || this.retryTimerHandle !== undefined) return;
    this.retryTimerHandle = this.deps.timer.set(() => {
      this.retryTimerHandle = undefined;
      void this.start(matchId, leaseId);
    }, this.deliveryDelayMs);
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
      const result = await simulateNextDelivery(db, matchId, Math.random, ownerId, (event) => publish?.(event), (event) => publish?.(event), DEMO_MATCH_ID);
      return { status: result.status };
    },
    nextCycle: async () => (await ensureDemoMatch(db)).match.id,
    timer: { set: (callback, delay) => setTimeout(callback, delay), clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>) },
    log, delayMs, ownerId,
  });
}

export async function initializeDemoInfrastructure(db: PrismaClient, lifecycle: DemoSimulatorLifecycle) {
  await db.$queryRaw`SELECT 1`;
  const seeded = await ensureDemoMatch(db);
  const started = await lifecycle.start(seeded.match.id, DEMO_MATCH_ID);
  return { ...seeded, started };
}
