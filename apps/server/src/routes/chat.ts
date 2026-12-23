import { Router, type Response } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { ChatRequestError, type ChatHistoryPage, type ChatMessageEvent, type ChatModeratedSubmission } from "../chat/repository.js";
import type { ChatModerator } from "../chat/moderation.js";

const matchIdSchema = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);
const textSchema = z.string().trim().min(1).max(300).refine((text) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text));
const cursorSchema = z.string().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);
const limitSchema = z.string().regex(/^\d{1,3}$/).transform(Number).refine((value) => value >= 1 && value <= 100);

function requestError(response: Response, error: unknown) {
  if (!(error instanceof ChatRequestError)) return false;
  switch (error.code) {
    case "MATCH_NOT_FOUND": response.status(404).json({ error: { code: error.code, message: "Match not found" } }); break;
    case "USER_NOT_FOUND": response.status(401).json({ error: { code: error.code, message: "Authenticated account is unavailable" } }); break;
    case "RATE_LIMITED": response.status(429).json({ error: { code: error.code, message: "Chat rate limit exceeded; try again shortly" } }); break;
    case "CURSOR_INVALID": response.status(400).json({ error: { code: error.code, message: "Invalid chat cursor" } }); break;
    case "RESERVATION_NOT_FOUND": response.status(409).json({ error: { code: error.code, message: "The moderation reservation expired; send the message again" } }); break;
  }
  return true;
}

export interface ChatApiRepository {
  matchExists(matchId: string): Promise<boolean>;
  reserve(input: { userId: string; matchId: string }): Promise<string>;
  finalize(input: ChatModeratedSubmission & { reservationId: string }): Promise<{ approved: true; message: ChatMessageEvent["message"] } | { approved: false }>;
  history(matchId: string, limit: number, cursor?: string): Promise<ChatHistoryPage | null>;
}

export function createChatRouter(repository: ChatApiRepository, moderator: ChatModerator, jwtSecret: string) {
  const router = Router();

  router.post("/matches/:id/chat", requireAuth(jwtSecret), requireRole("FAN"), async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    const body = z.object({ text: textSchema }).strict().safeParse(request.body);
    if (!matchId.success || !body.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Message text must contain 1 to 300 valid characters" } });
    try {
      const reservationId = await repository.reserve({ userId: request.user!.id, matchId: matchId.data });
      const decision = await moderator.moderate(body.data.text);
      const result = await repository.finalize({ reservationId, userId: request.user!.id, matchId: matchId.data, text: body.data.text, approved: decision.approved, category: decision.category });
      if (!result.approved) return response.status(422).json({ error: { code: "MESSAGE_REJECTED", message: "This message was rejected by moderation" } });
      return response.status(201).json({ message: result.message });
    } catch (error) {
      if (requestError(response, error)) return;
      console.error("Chat message submission failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not send chat message" } });
    }
  });

  router.get("/matches/:id/chat", async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    const rawLimit = request.query.limit;
    const limit = rawLimit === undefined ? 50 : limitSchema.safeParse(rawLimit);
    const rawCursor = request.query.cursor;
    const cursor = rawCursor === undefined ? undefined : cursorSchema.safeParse(rawCursor);
    if (!matchId.success || (typeof limit !== "number" && !limit.success) || (cursor !== undefined && !cursor.success)) {
      return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid match, cursor or page limit" } });
    }
    try {
      const page = await repository.history(matchId.data, typeof limit === "number" ? limit : limit.data, cursor && cursor.success ? cursor.data : undefined);
      if (!page) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      return response.status(200).json(page);
    } catch (error) {
      if (requestError(response, error)) return;
      console.error("Chat history request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load chat history" } });
    }
  });
  return router;
}
