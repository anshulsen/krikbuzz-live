import type { PrismaClient } from "../generated/prisma/client.js";

export type CommentaryJob = { id: string; matchId: string; ballId: string; attempts: number };
export type CommentaryCommittedEvent = { type: "ai_commentary"; matchId: string; commentary: { id: string; ballId: string; ballSeq: number; text: string; source: "GEMINI" | "LOCAL_FALLBACK"; createdAt: Date } };
export type CommentarySupersededEvent = { type: "ai_commentary_superseded"; matchId: string; commentaryId: string; ballId: string; ballSeq: number };
export type CommentaryEvent = CommentaryCommittedEvent | CommentarySupersededEvent;
export type CommentaryPage = { commentaries: CommentaryCommittedEvent["commentary"][]; nextCursor: string | null };

export class PrismaCommentaryRepository {
  constructor(private readonly db: PrismaClient, private readonly publishEvent?: (event: CommentaryEvent) => void) {}

  async reconcile(batchSize = 250) {
    await this.db.aiCommentary.updateMany({
      where: { status: "FAILED", failureClass: { in: ["PROCESSING_ERROR", "PERSISTED_FACTS_UNAVAILABLE"] }, nextAttemptAt: { lte: new Date() } },
      data: { status: "PENDING", attempts: 0, failureClass: null },
    });
    const corrected = await this.db.ball.findMany({ where: { correctionOfId: { not: null } }, select: { correctionOfId: true } });
    const parents = corrected.map((entry) => entry.correctionOfId).filter((id): id is string => id !== null);
    if (parents.length) {
      const stale = await this.db.aiCommentary.findMany({ where: { ballId: { in: parents }, status: "PUBLISHED" }, include: { ball: { select: { seq: true } } } });
      await this.db.aiCommentary.updateMany({
        where: { ballId: { in: parents }, status: { not: "SUPERSEDED" } },
        data: { status: "SUPERSEDED", text: null, supersededAt: new Date(), leaseUntil: null },
      });
      for (const row of stale) {
        try { this.publishEvent?.({ type: "ai_commentary_superseded", matchId: row.matchId, commentaryId: row.id, ballId: row.ballId, ballSeq: row.ball.seq }); }
        catch (error) { console.error("Superseded commentary publication failed", { matchId: row.matchId, name: error instanceof Error ? error.name : "UnknownError" }); }
      }
    }
    const missing = await this.db.ball.findMany({
      where: { aiCommentary: null }, select: { id: true, matchId: true }, orderBy: [{ matchId: "asc" }, { seq: "asc" }], take: batchSize,
    });
    if (missing.length) await this.db.aiCommentary.createMany({
      data: missing.map((ball) => ({ matchId: ball.matchId, ballId: ball.id, status: "PENDING" as const })), skipDuplicates: true,
    });
    return missing.length;
  }

  async claim(): Promise<CommentaryJob | null> {
    return this.db.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; matchId: string; ballId: string; attempts: number }>>`
        SELECT "id", "matchId", "ballId", "attempts"
        FROM "AiCommentary"
        WHERE ("status" = 'PENDING' AND "nextAttemptAt" <= NOW())
           OR ("status" = 'PROCESSING' AND "leaseUntil" < NOW())
        ORDER BY "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      `;
      const row = rows[0];
      if (!row) return null;
      await tx.aiCommentary.update({ where: { id: row.id }, data: { status: "PROCESSING", attempts: { increment: 1 }, leaseUntil: new Date(Date.now() + 30_000) } });
      return { ...row, attempts: row.attempts + 1 };
    });
  }

  async publish(job: CommentaryJob, text: string, source: "GEMINI" | "LOCAL_FALLBACK", ballSeq: number) {
    const committed = await this.db.$transaction(async (tx) => {
      const correction = await tx.ball.findFirst({ where: { correctionOfId: job.ballId }, select: { id: true } });
      if (correction) {
        await tx.aiCommentary.updateMany({ where: { id: job.id, status: "PROCESSING" }, data: { status: "SUPERSEDED", text: null, supersededAt: new Date(), leaseUntil: null } });
        return null;
      }
      const changed = await tx.aiCommentary.updateMany({ where: { id: job.id, status: "PROCESSING" }, data: { status: "PUBLISHED", text, source, failureClass: null, leaseUntil: null } });
      if (!changed.count) return null;
      const row = await tx.aiCommentary.findUnique({ where: { id: job.id }, select: { id: true, matchId: true, ballId: true, text: true, source: true, createdAt: true } });
      if (!row?.text || !row.source) return null;
      return { type: "ai_commentary" as const, matchId: row.matchId, commentary: { id: row.id, ballId: row.ballId, ballSeq, text: row.text, source: row.source, createdAt: row.createdAt } };
    });
    if (committed) {
      try { this.publishEvent?.(committed); }
      catch (error) { console.error("Committed AI commentary publication failed", { matchId: committed.matchId, name: error instanceof Error ? error.name : "UnknownError" }); }
    }
    return committed;
  }

  async retry(job: CommentaryJob, failureClass: string, maxAttempts: number) {
    const terminal = job.attempts >= maxAttempts;
    await this.db.aiCommentary.updateMany({
      where: { id: job.id, status: "PROCESSING" },
      data: terminal
        ? { status: "FAILED", failureClass, leaseUntil: null, nextAttemptAt: new Date(Date.now() + 30_000) }
        : { status: "PENDING", failureClass, leaseUntil: null, nextAttemptAt: new Date(Date.now() + Math.min(30_000, 1000 * 2 ** (job.attempts - 1))) },
    });
  }

  async history(matchId: string, limit: number, cursor?: string): Promise<CommentaryPage | null> {
    if (!await this.db.match.findUnique({ where: { id: matchId }, select: { id: true } })) return null;
    let cursorRow: { id: string; createdAt: Date } | null = null;
    if (cursor) {
      const row = await this.db.aiCommentary.findFirst({ where: { id: cursor, matchId, status: "PUBLISHED" }, select: { id: true, createdAt: true } });
      if (!row) return null;
      cursorRow = row;
    }
    const rows = await this.db.aiCommentary.findMany({
      where: { matchId, status: "PUBLISHED", ball: { is: { correction: { is: null } } }, ...(cursorRow ? { OR: [{ createdAt: { lt: cursorRow.createdAt } }, { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } }] } : {}) },
      include: { ball: { select: { seq: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
    });
    const hasMore = rows.length > limit; const page = rows.slice(0, limit);
    return { commentaries: page.reverse().map((row) => ({ id: row.id, ballId: row.ballId, ballSeq: row.ball.seq, text: row.text ?? "", source: row.source ?? "LOCAL_FALLBACK", createdAt: row.createdAt })), nextCursor: hasMore ? page.at(-1)!.id : null };
  }
}
