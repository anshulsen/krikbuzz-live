import type { GeminiJsonClient } from "./gemini.js";
import { PrismaAiFacts } from "./facts.js";
import { PrismaCommentaryRepository, type CommentaryJob } from "./commentary-repository.js";

const SYSTEM = `Write one concise cricket commentary line using only the supplied batter, bowler, and delivery outcome. Do not add a score, statistic, player, fielding detail, cause, or event that is not present. Return JSON only as {"line":"..."}.`;
const GEMINI_GRACE_MS = 300;
type CommentaryLine = { line?: unknown };
type BallFacts = { facts: Array<{ factId: string; value: string | number | boolean | null; display: string }>; seq: number; cacheKey: string; fallbackLine: string; names: string[] };

export function validCommentaryLine(line: unknown, facts: BallFacts) {
  if (typeof line !== "string" || line.trim().length < 8 || line.trim().length > 240 || /[\r\n\u0000-\u001f]/.test(line)) return false;
  const allowedNumbers = new Set(JSON.stringify(facts.facts).match(/\b\d+(?:\.\d+)?\b/g) ?? []);
  return (line.match(/\b\d+(?:\.\d+)?\b/g) ?? []).every((number) => allowedNumbers.has(number));
}

export class CommentaryWorker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopping = false;
  private currentTick: Promise<void> | undefined;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly lineCache = new Map<string, { text: string; source: "GEMINI" | "LOCAL_FALLBACK" }>();
  constructor(
    private readonly repository: Pick<PrismaCommentaryRepository, "reconcile" | "claim" | "publish" | "retry">,
    private readonly facts: Pick<PrismaAiFacts, "forBall">,
    private readonly gemini: GeminiJsonClient,
    private readonly options: { concurrency: number; pollMs: number; maxAttempts: number },
  ) {}

  start() {
    if (this.timer) return;
    this.stopping = false;
    this.requestTick();
    this.timer = setInterval(() => this.requestTick(), this.options.pollMs);
  }

  /** Schedules work without awaiting any queue or database operation on the ball path. */
  enqueue() {
    if (!this.stopping) setImmediate(() => this.requestTick());
  }

  async stop() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.currentTick;
    await Promise.allSettled([...this.inFlight]);
  }

  private requestTick() {
    if (this.stopping || this.currentTick) return;
    const task = this.tick();
    this.currentTick = task;
    void task.finally(() => { if (this.currentTick === task) this.currentTick = undefined; });
  }

  private async tick() {
    if (this.stopping) return;
    try {
      await this.repository.reconcile();
      while (!this.stopping && this.inFlight.size < this.options.concurrency) {
        const job = await this.repository.claim();
        if (!job) break;
        const task = this.process(job).finally(() => this.inFlight.delete(task));
        this.inFlight.add(task);
      }
    } catch (error) {
      console.error("AI commentary queue tick failed", { name: error instanceof Error ? error.name : "UnknownError" });
    }
  }

  private async process(job: CommentaryJob) {
    let pendingGeneration: Promise<CommentaryLine | null> | undefined;
    let providerTimedOut = false;
    try {
      const persisted = await this.facts.forBall(job.matchId, job.ballId) as BallFacts | null;
      if (!persisted) { await this.repository.retry(job, "PERSISTED_FACTS_UNAVAILABLE", this.options.maxAttempts); return; }
      let line = this.lineCache.get(persisted.cacheKey);
      if (!line) {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          pendingGeneration = this.gemini.generateJson<CommentaryLine>(SYSTEM, { batter: persisted.facts[0]?.value, bowler: persisted.facts[1]?.value, outcome: persisted.facts[2]?.value }).catch(() => null);
          const result = await Promise.race([
            pendingGeneration,
            new Promise<null>((resolve) => { timeout = setTimeout(() => { providerTimedOut = true; resolve(null); }, GEMINI_GRACE_MS); }),
          ]);
          line = result && typeof result.line === "string" && validCommentaryLine(result.line, persisted)
            ? { text: result.line.trim(), source: "GEMINI" }
            : { text: persisted.fallbackLine, source: "LOCAL_FALLBACK" };
        } catch {
          line = { text: persisted.fallbackLine, source: "LOCAL_FALLBACK" };
        } finally {
          if (timeout) clearTimeout(timeout);
        }
        this.lineCache.set(persisted.cacheKey, line);
        if (this.lineCache.size > 1_000) this.lineCache.delete(this.lineCache.keys().next().value!);
      }
      await this.repository.publish(job, line.text, line.source, persisted.seq);
    } catch (error) {
      console.error("AI commentary job failed", { matchId: job.matchId, ballId: job.ballId, name: error instanceof Error ? error.name : "UnknownError" });
      await this.repository.retry(job, "PROCESSING_ERROR", this.options.maxAttempts).catch((retryError: unknown) => {
        console.error("AI commentary retry scheduling failed", { matchId: job.matchId, ballId: job.ballId, name: retryError instanceof Error ? retryError.name : "UnknownError" });
      });
    } finally {
      if (providerTimedOut) await pendingGeneration;
    }
  }
}
