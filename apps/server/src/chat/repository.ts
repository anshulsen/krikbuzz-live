import type { PrismaClient } from "../generated/prisma/client.js";
import type { ModerationCategory } from "./moderation.js";

export type ChatMessageEvent = {
  type: "chat_message";
  matchId: string;
  message: { id: string; user: { id: string; displayName: string }; text: string; createdAt: Date };
};
export class ChatRequestError extends Error {
  constructor(readonly code: "MATCH_NOT_FOUND" | "USER_NOT_FOUND" | "RATE_LIMITED" | "CURSOR_INVALID" | "RESERVATION_NOT_FOUND") {
    super(code); this.name = "ChatRequestError";
  }
}
export type ChatModeratedSubmission = { userId: string; matchId: string; text: string; approved: boolean; category: ModerationCategory };
export type ChatHistoryPage = { messages: ChatMessageEvent["message"][]; nextCursor: string | null };

export class PrismaChatRepository {
  constructor(private readonly db: PrismaClient, private readonly onCommitted?: (event: ChatMessageEvent) => void) {}

  async matchExists(matchId: string) {
    return (await this.db.match.findUnique({ where: { id: matchId }, select: { id: true } })) !== null;
  }

  /** Reserves one rolling-window slot before calling a moderation provider. */
  async reserve(input: { userId: string; matchId: string }) {
    return this.db.$transaction(async (tx) => {
      if (!await tx.match.findUnique({ where: { id: input.matchId }, select: { id: true } })) throw new ChatRequestError("MATCH_NOT_FOUND");
      const users = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "User" WHERE "id" = ${input.userId} FOR UPDATE`;
      if (users.length === 0) throw new ChatRequestError("USER_NOT_FOUND");
      const counts = await tx.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS "count" FROM "ChatMessage"
        WHERE "userId" = ${input.userId} AND "matchId" = ${input.matchId} AND "createdAt" > NOW() - INTERVAL '10 seconds'
      `;
      if ((counts[0]?.count ?? 0) >= 5) throw new ChatRequestError("RATE_LIMITED");
      const row = await tx.chatMessage.create({ data: {
        matchId: input.matchId, userId: input.userId, text: "[moderation pending]",
        moderationStatus: "REJECTED", moderationCategory: "PENDING",
      }, select: { id: true } });
      return row.id;
    });
  }

  async finalize(input: ChatModeratedSubmission & { reservationId: string }) {
    let committed;
    try {
      committed = await this.db.$transaction(async (tx) => {
        const changed = await tx.chatMessage.updateMany({
          where: { id: input.reservationId, matchId: input.matchId, userId: input.userId, moderationStatus: "REJECTED", moderationCategory: "PENDING" },
          data: {
            text: input.approved ? input.text : "[removed by moderation]",
            moderationStatus: input.approved ? "APPROVED" : "REJECTED",
            moderationCategory: input.approved ? null : input.category,
          },
        });
        if (!changed.count) throw new ChatRequestError("RESERVATION_NOT_FOUND");
        const message = await tx.chatMessage.findUnique({ where: { id: input.reservationId }, include: { user: { select: { id: true, name: true } } } });
        if (!message) throw new ChatRequestError("RESERVATION_NOT_FOUND");
        return { approved: input.approved, message };
      });
    } catch (error) {
      if (error instanceof ChatRequestError) throw error;
      throw error;
    }

    if (committed.approved) {
      const event: ChatMessageEvent = {
        type: "chat_message", matchId: input.matchId,
        message: { id: committed.message.id, user: { id: committed.message.user.id, displayName: committed.message.user.name }, text: committed.message.text, createdAt: committed.message.createdAt },
      };
      try { this.onCommitted?.(event); }
      catch (error) { console.error("Committed chat message publication failed", { matchId: input.matchId, name: error instanceof Error ? error.name : "UnknownError" }); }
      return { approved: true as const, message: event.message };
    }
    return { approved: false as const };
  }

  async submit(input: ChatModeratedSubmission) {
    const reservationId = await this.reserve({ userId: input.userId, matchId: input.matchId });
    return this.finalize({ ...input, reservationId });
  }

  async history(matchId: string, limit: number, cursor?: string): Promise<ChatHistoryPage | null> {
    if (!await this.db.match.findUnique({ where: { id: matchId }, select: { id: true } })) return null;
    let cursorMessage: { id: string; createdAt: Date } | null = null;
    if (cursor) {
      const found = await this.db.chatMessage.findFirst({ where: { id: cursor, matchId, moderationStatus: "APPROVED" }, select: { id: true, createdAt: true } });
      if (!found) throw new ChatRequestError("CURSOR_INVALID");
      cursorMessage = found;
    }
    const rows = await this.db.chatMessage.findMany({
      where: {
        matchId, moderationStatus: "APPROVED",
        ...(cursorMessage ? { OR: [
          { createdAt: { lt: cursorMessage.createdAt } },
          { createdAt: cursorMessage.createdAt, id: { lt: cursorMessage.id } },
        ] } : {}),
      },
      include: { user: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const nextCursor = hasMore ? page.at(-1)!.id : null;
    return {
      messages: page.reverse().map((row) => ({ id: row.id, user: { id: row.user.id, displayName: row.user.name }, text: row.text, createdAt: row.createdAt })),
      nextCursor,
    };
  }
}
