import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { API_BUCKETS, type StoredPredictionBucket } from "../predictions/settlement.js";
import { PredictionRequestError, type PredictionRepository } from "../predictions/repository.js";

const matchIdSchema = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);
const submitSchema = z.object({
  innings: z.number().int().min(1),
  over: z.number().int().min(1),
  bucket: z.enum(API_BUCKETS),
}).strict();
const lookupSchema = z.object({
  innings: z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger).refine((value) => value >= 1),
  over: z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger).refine((value) => value >= 1),
}).strict();

function apiBucket(bucket: StoredPredictionBucket) {
  return bucket === "ZERO_TO_FIVE" ? "0-5" : bucket === "SIX_TO_TEN" ? "6-10" : "11+";
}

function predictionError(response: import("express").Response, error: unknown) {
  if (!(error instanceof PredictionRequestError)) return false;
  switch (error.code) {
    case "MATCH_NOT_FOUND": response.status(404).json({ error: { code: error.code, message: "Match not found" } }); break;
    case "INNINGS_NOT_FOUND": response.status(404).json({ error: { code: error.code, message: "Innings not found for this match" } }); break;
    case "DUPLICATE_PREDICTION": response.status(409).json({ error: { code: error.code, message: "You already predicted this over" } }); break;
    case "OVER_STARTED": response.status(409).json({ error: { code: error.code, message: "Predictions are locked after the over starts" } }); break;
    case "OPPORTUNITY_CLOSED": response.status(409).json({ error: { code: error.code, message: "Predictions are open only for the next permitted over" } }); break;
    case "INNINGS_COMPLETED": response.status(409).json({ error: { code: error.code, message: "This innings is complete" } }); break;
    case "OVER_OUT_OF_RANGE": response.status(400).json({ error: { code: error.code, message: "Over is outside this innings limit" } }); break;
  }
  return true;
}

export function createPredictionsRouter(repository: PredictionRepository, jwtSecret: string) {
  const router = Router();

  router.post("/matches/:id/predictions", requireAuth(jwtSecret), requireRole("FAN"), async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    const body = submitSchema.safeParse(request.body);
    if (!matchId.success || !body.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide a match ID, innings, 1-based over, and supported bucket" } });
    try {
      const prediction = await repository.submit({
        userId: request.user!.id, matchId: matchId.data,
        inningsNumber: body.data.innings, overIndex: body.data.over - 1, bucket: body.data.bucket,
      });
      return response.status(201).json({ prediction: {
        id: prediction.id, innings: body.data.innings, over: body.data.over,
        bucket: apiBucket(prediction.bucket), points: prediction.points,
        status: prediction.status, submittedAt: prediction.submittedAt,
      } });
    } catch (error) {
      if (predictionError(response, error)) return;
      console.error("Prediction request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not submit prediction" } });
    }
  });

  router.get("/matches/:id/predictions", requireAuth(jwtSecret), requireRole("FAN"), async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    const query = lookupSchema.safeParse(request.query);
    if (!matchId.success || !query.success) return response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Provide an innings number and 1-based over" } });
    try {
      const result = await repository.getForUser(request.user!.id, matchId.data, query.data.innings, query.data.over - 1);
      if (!result.matchExists) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      return response.status(200).json({ prediction: result.prediction });
    } catch (error) {
      console.error("Prediction lookup failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load prediction" } });
    }
  });

  router.get("/matches/:id/leaderboard", async (request, response) => {
    const matchId = matchIdSchema.safeParse(request.params.id);
    if (!matchId.success) return response.status(400).json({ error: { code: "INVALID_MATCH_ID", message: "Invalid match ID" } });
    try {
      const leaderboard = await repository.leaderboard(matchId.data);
      if (leaderboard === null) return response.status(404).json({ error: { code: "MATCH_NOT_FOUND", message: "Match not found" } });
      return response.status(200).json({ leaderboard });
    } catch (error) {
      console.error("Leaderboard request failed", { name: error instanceof Error ? error.name : "UnknownError" });
      return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load leaderboard" } });
    }
  });
  return router;
}
