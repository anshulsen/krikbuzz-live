import { Router } from "express";
import { z } from "zod";
import { GeminiServiceError } from "../ai/gemini.js";
import { AskMatchService, InvalidMatchAnswer, UnsupportedMatchQuestion } from "../ai/ask.js";
import type { PrismaCommentaryRepository } from "../ai/commentary-repository.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const matchIdSchema = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);
const questionSchema = z.string().trim().min(1).max(500).refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value));
const pageLimitSchema = z.string().regex(/^\d{1,3}$/).transform(Number).refine((value) => value >= 1 && value <= 100);
const cursorSchema = z.string().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);

export function createAiRouter(ask: AskMatchService, commentary: Pick<PrismaCommentaryRepository, "history">, jwtSecret: string) {
  const router = Router();
  router.post("/matches/:id/ask", requireAuth(jwtSecret), requireRole("FAN"), async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    const body = z.object({ question: questionSchema }).strict().safeParse(request.body);
    if (!matchId.success || !body.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide a question of 1 to 500 valid characters" } });
    try {
      const answer = await ask.answer(matchId.data, body.data.question);
      if (!answer) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      return response.status(200).json(answer);
    } catch (error) {
      if (error instanceof UnsupportedMatchQuestion) return response.status(422).json({ error: { code: "UNSUPPORTED_QUESTION", message: "The stored match data cannot answer that question" } });
      if (error instanceof InvalidMatchAnswer) return response.status(503).json({ error: { code: "AI_RESPONSE_INVALID", message: "Could not verify an answer from match data" } });
      if (error instanceof GeminiServiceError) return response.status(503).json({ error: { code: "AI_UNAVAILABLE", message: "Ask the Match is temporarily unavailable" } });
      console.error("Ask the Match failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not answer from match data" } });
    }
  });

  router.get("/matches/:id/commentary", async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    const rawLimit = request.query.limit;
    const limit = rawLimit === undefined ? 50 : pageLimitSchema.safeParse(rawLimit);
    const rawCursor = request.query.cursor;
    const cursor = rawCursor === undefined ? undefined : cursorSchema.safeParse(rawCursor);
    if (!matchId.success || (typeof limit !== "number" && !limit.success) || (cursor !== undefined && !cursor.success)) {
      return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Invalid commentary match, cursor or page limit" } });
    }
    try {
      const page = await commentary.history(matchId.data, typeof limit === "number" ? limit : limit.data, cursor?.success ? cursor.data : undefined);
      if (!page) return response.status(404).json({ error: { code: "COMMENTARY_NOT_FOUND", message: "Match or commentary cursor not found" } });
      return response.status(200).json(page);
    } catch (error) {
      console.error("Commentary history request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load commentary history" } });
    }
  });
  return router;
}
