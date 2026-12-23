import { Router } from "express";
import { z } from "zod";
import type { PrismaMatchData } from "../realtime/match-data.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

const matchIdSchema = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);
const sinceSchema = z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger).refine((value) => value >= 0);

export function parseSince(value: unknown): number | null {
  if (value === undefined) return 0;
  const parsed = sinceSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type MatchRouteData = Pick<PrismaMatchData, "matchExists" | "readAllAfter" | "snapshot" | "list">
  & Partial<Pick<PrismaMatchData, "canonicalMatchId" | "resolveMatchId">>;

export function createMatchesRouter(data: MatchRouteData, options?: { jwtSecret: string; simulateOnce(matchId: string): Promise<boolean> }) {
  const router = Router();

  router.get("/", async (_request, response) => {
    try {
      return response.status(200).json({ matches: await data.list() });
    } catch (error) {
      console.error("Match list request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load matches" } });
    }
  });

  router.get("/:id/balls", async (request, response) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    const since = parseSince(request.query.since);
    if (!parsedId.success || since === null) return response.status(400).json({ error: { code: "INVALID_QUERY", message: "Invalid match ID or since sequence" } });
    try {
      if (!await data.matchExists(parsedId.data)) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      const resolvedId = await data.resolveMatchId?.(parsedId.data) ?? data.canonicalMatchId?.(parsedId.data) ?? parsedId.data;
      const events = await data.readAllAfter(resolvedId, since);
      return response.status(200).json({ balls: events.map((event) => event.ball) });
    } catch (error) {
      console.error("Match ball history request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load match history" } });
    }
  });

  router.get("/:id", async (request, response) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) return response.status(400).json({ error: { code: "INVALID_MATCH_ID", message: "Invalid match ID" } });
    try {
      const snapshot = await data.snapshot(data.canonicalMatchId?.(parsedId.data) ?? parsedId.data);
      if (!snapshot) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      return response.status(200).json(snapshot);
    } catch (error) {
      console.error("Match snapshot request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load match state" } });
    }
  });
  if (options) router.post("/:id/simulate", requireAuth(options.jwtSecret), requireRole("ADMIN"), async (request, response) => {
    const parsedId = matchIdSchema.safeParse(request.params.id);
    if (!parsedId.success) return response.status(400).json({ error: { code: "INVALID_MATCH_ID", message: "Invalid match ID" } });
    try {
      const resolvedId = await data.resolveMatchId?.(parsedId.data) ?? data.canonicalMatchId?.(parsedId.data) ?? parsedId.data;
      const snapshot = await data.snapshot(resolvedId);
      if (!snapshot) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      if (snapshot.match.source !== "SIMULATED" || snapshot.match.format !== "T20") return response.status(409).json({ error: { code: "SIMULATION_NOT_AVAILABLE", message: "Only the active simulated T20 match can be advanced" } });
      if (!await options.simulateOnce(resolvedId)) return response.status(409).json({ error: { code: "SIMULATOR_NOT_OWNER", message: "The active simulator owner is unavailable" } });
      return response.status(202).json({ status: "accepted", matchId: resolvedId });
    } catch (error) {
      console.error("Admin simulation request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not advance the simulated match" } });
    }
  });
  return router;
}
