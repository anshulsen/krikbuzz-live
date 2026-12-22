import { GeminiServiceError, type GeminiFailureClass, type GeminiJsonClient } from "./gemini.js";
import { PrismaAiFacts } from "./facts.js";
import { PrismaCommentaryRepository, type CommentaryJob } from "./commentary-repository.js";

const SYSTEM = `Select only persisted cricket facts for a one-line match commentary. The input facts are authoritative. Do not add facts, names, numbers, causes, or events. Return JSON only: {"factIds":["..." ]}. Select one to three exact fact IDs from the provided list.`;
type CommentarySelection = { factIds?: unknown };

function fallbackLine(facts: Array<{ display: string }>) {
  return facts.map((fact) => fact.display).join(". ").slice(0, 240) || "A delivery has been recorded in the match.";
}

export class CommentaryWorker {
  private timer: ReturnType<typeof setInterval> | undefined;
  private stopping = false;
  private currentTick: Promise<void> | undefined;
  private readonly inFlight = new Set<Promise<void>>();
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
    try {
      const persisted = await this.facts.forBall(job.matchId, job.ballId);
      if (!persisted) { await this.repository.retry(job, "PERSISTED_FACTS_UNAVAILABLE", this.options.maxAttempts); return; }
      let text: string; let source: "GEMINI" | "LOCAL_FALLBACK" = "GEMINI";
      try {
        const result = await this.gemini.generateJson<CommentarySelection>(SYSTEM, { facts: persisted.facts });
        if (!Array.isArray(result.factIds) || result.factIds.length < 1 || result.factIds.length > 3 || result.factIds.some((id) => typeof id !== "string")) {
          throw new GeminiServiceError("MALFORMED");
        }
        const byId = new Map(persisted.facts.map((fact) => [fact.factId, fact]));
        const selected = result.factIds.map((id) => byId.get(id as string));
        if (selected.some((fact) => !fact) || new Set(result.factIds).size !== result.factIds.length) throw new GeminiServiceError("MALFORMED");
        text = fallbackLine(selected as Array<{ display: string }>);
      } catch (error) {
        const failureClass: GeminiFailureClass = error instanceof GeminiServiceError ? error.failureClass : "UNAVAILABLE";
        if (job.attempts < this.options.maxAttempts) { await this.repository.retry(job, failureClass, this.options.maxAttempts); return; }
        source = "LOCAL_FALLBACK";
        text = fallbackLine(persisted.facts);
      }
      await this.repository.publish(job, text, source, persisted.seq);
    } catch (error) {
      console.error("AI commentary job failed", { matchId: job.matchId, ballId: job.ballId, name: error instanceof Error ? error.name : "UnknownError" });
      await this.repository.retry(job, "PROCESSING_ERROR", this.options.maxAttempts).catch((retryError: unknown) => {
        console.error("AI commentary retry scheduling failed", { matchId: job.matchId, ballId: job.ballId, name: retryError instanceof Error ? retryError.name : "UnknownError" });
      });
    }
  }
}
