import { Router, type Response } from "express";
import { z } from "zod";
import type { PrismaDiscoveryRepository } from "../discovery/repository.js";

const idSchema = z.string().trim().min(1).max(30).regex(/^[A-Za-z0-9_-]+$/);
const searchSchema = z.string().trim().max(100).optional().transform((value) => value || undefined);
const pageSchema = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSizeSchema = z.coerce.number().int().min(1).max(50).default(20);
const directoryQuery = z.object({ q: searchSchema, page: pageSchema, pageSize: pageSizeSchema });
const seriesQuery = directoryQuery.extend({ format: z.enum(["T20", "ODI", "TEST"]).optional() });
const teamQuery = directoryQuery.extend({ countryId: idSchema.optional(), kind: z.enum(["NATIONAL", "FRANCHISE", "DOMESTIC"]).optional() });
const playerQuery = directoryQuery.extend({
  countryId: idSchema.optional(), teamId: idSchema.optional(),
  role: z.enum(["BATTER", "WICKET_KEEPER", "ALL_ROUNDER", "BOWLER"]).optional(),
});
const seriesDetailQuery = z.object({ matchPage: pageSchema, matchPageSize: pageSizeSchema });

function invalid(response: Response, message: string) {
  return response.status(400).json({ error: { code: "INVALID_QUERY", message } });
}

export function createDiscoveryRouter(repository: PrismaDiscoveryRepository) {
  const router = Router();
  router.get("/series", async (request, response) => {
    const parsed = seriesQuery.safeParse(request.query);
    if (!parsed.success) return invalid(response, "Invalid series search or pagination parameters");
    try { return response.status(200).json(await repository.listSeries(parsed.data)); }
    catch (error) { console.error("Series directory failed", { name: error instanceof Error ? error.name : "UnknownError" }); return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load series" } }); }
  });
  router.get("/series/:id", async (request, response) => {
    const id = idSchema.safeParse(request.params.id);
    const query = seriesDetailQuery.safeParse(request.query);
    if (!id.success || !query.success) return invalid(response, "Invalid series ID or match pagination parameters");
    try {
      const result = await repository.getSeries(id.data, query.data.matchPage, query.data.matchPageSize);
      return result ? response.status(200).json(result) : response.status(404).json({ error: { code: "SERIES_NOT_FOUND", message: "Series not found" } });
    } catch (error) { console.error("Series detail failed", { name: error instanceof Error ? error.name : "UnknownError" }); return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load series" } }); }
  });
  router.get("/teams", async (request, response) => {
    const parsed = teamQuery.safeParse(request.query);
    if (!parsed.success) return invalid(response, "Invalid team search or pagination parameters");
    try { return response.status(200).json(await repository.listTeams(parsed.data)); }
    catch (error) { console.error("Team directory failed", { name: error instanceof Error ? error.name : "UnknownError" }); return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load teams" } }); }
  });
  router.get("/teams/:id", async (request, response) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) return invalid(response, "Invalid team ID");
    try {
      const result = await repository.getTeam(id.data);
      return result ? response.status(200).json(result) : response.status(404).json({ error: { code: "TEAM_NOT_FOUND", message: "Team not found" } });
    } catch (error) { console.error("Team detail failed", { name: error instanceof Error ? error.name : "UnknownError" }); return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load team" } }); }
  });
  router.get("/players", async (request, response) => {
    const parsed = playerQuery.safeParse(request.query);
    if (!parsed.success) return invalid(response, "Invalid player search or pagination parameters");
    try { return response.status(200).json(await repository.listPlayers(parsed.data)); }
    catch (error) { console.error("Player directory failed", { name: error instanceof Error ? error.name : "UnknownError" }); return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load players" } }); }
  });
  router.get("/players/:id", async (request, response) => {
    const id = idSchema.safeParse(request.params.id);
    if (!id.success) return invalid(response, "Invalid player ID");
    try {
      const result = await repository.getPlayer(id.data);
      return result ? response.status(200).json(result) : response.status(404).json({ error: { code: "PLAYER_NOT_FOUND", message: "Player not found" } });
    } catch (error) { console.error("Player detail failed", { name: error instanceof Error ? error.name : "UnknownError" }); return response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Could not load player" } }); }
  });
  return router;
}
