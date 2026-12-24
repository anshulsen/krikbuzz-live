import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings, effectiveDeliveryEvents } from "../cricket/scoring.js";
import type { PersistedDelivery } from "../cricket/types.js";
import { DEMO_CYCLE_ID_PREFIX, DEMO_MATCH_ID } from "../cricket/demo-seed.js";
import { toStoredBucket, type ApiPredictionBucket, type StoredPredictionBucket } from "./settlement.js";

export class PredictionRequestError extends Error {
  constructor(readonly code: "MATCH_NOT_FOUND" | "INNINGS_NOT_FOUND" | "INNINGS_COMPLETED" | "OVER_OUT_OF_RANGE" | "OVER_STARTED" | "OPPORTUNITY_CLOSED" | "DUPLICATE_PREDICTION") {
    super(code);
    this.name = "PredictionRequestError";
  }
}

export type PredictionStateInnings = {
  id: string; inningsNumber: number; status: string; oversLimit: number | null; targetRuns: number | null; balls: PersistedDelivery[];
};
export type PredictionStateMatch = {
  id: string; status: string; source: string; format: string; currentInningsNumber: number | null; createdAt: Date; innings: PredictionStateInnings[];
};
export type PredictionOpportunity = { inningsNumber: number; overIndex: number };

/** Derives the only open 1-based public prediction over from persisted deliveries. */
export function nextPredictionOpportunity(match: PredictionStateMatch): PredictionOpportunity | null {
  if (match.status === "COMPLETED" || match.status === "ABANDONED") return null;
  const ordered = [...match.innings].sort((a, b) => a.inningsNumber - b.inningsNumber);
  let active = match.currentInningsNumber === null ? undefined : ordered.find((entry) => entry.inningsNumber === match.currentInningsNumber);
  if (active) {
    const state = calculateInnings(active.balls, { oversLimit: active.oversLimit, targetRuns: active.targetRuns, freeHitAfterNoBall: match.format !== "TEST" });
    if (state.status === "COMPLETED") active = undefined;
  }
  active ??= ordered.find((entry) => calculateInnings(entry.balls, {
    oversLimit: entry.oversLimit, targetRuns: entry.targetRuns, freeHitAfterNoBall: match.format !== "TEST",
  }).status !== "COMPLETED");
  if (!active) return null;

  const state = calculateInnings(active.balls, { oversLimit: active.oversLimit, targetRuns: active.targetRuns, freeHitAfterNoBall: match.format !== "TEST" });
  const nextInnings = () => ordered.find((entry) => entry.inningsNumber > active!.inningsNumber && calculateInnings(entry.balls, {
    oversLimit: entry.oversLimit, targetRuns: entry.targetRuns, freeHitAfterNoBall: match.format !== "TEST",
  }).status !== "COMPLETED");
  if (state.status === "COMPLETED") {
    const next = nextInnings();
    return next ? { inningsNumber: next.inningsNumber, overIndex: 0 } : null;
  }

  const overStarted = effectiveDeliveryEvents(active.balls).some((ball) => ball.overIndex === state.completedOvers);
  const overIndex = state.completedOvers + Number(overStarted);
  if (active.oversLimit !== null && overIndex >= active.oversLimit) {
    const next = nextInnings();
    return next ? { inningsNumber: next.inningsNumber, overIndex: 0 } : null;
  }
  return { inningsNumber: active.inningsNumber, overIndex };
}

function isDemoMatch(id: string) {
  return id === DEMO_MATCH_ID || id.startsWith(DEMO_CYCLE_ID_PREFIX);
}

function finalSecondInningsOverStarted(match: PredictionStateMatch) {
  if (match.status !== "LIVE" || match.source !== "SIMULATED" || match.format !== "T20" || match.currentInningsNumber !== 2) return false;
  const innings = match.innings.find((entry) => entry.inningsNumber === 2);
  if (!innings || innings.oversLimit === null || innings.oversLimit < 1) return false;
  const state = calculateInnings(innings.balls, {
    oversLimit: innings.oversLimit, targetRuns: innings.targetRuns, freeHitAfterNoBall: true,
  });
  if (state.status === "COMPLETED" || state.completedOvers !== innings.oversLimit - 1) return false;
  return effectiveDeliveryEvents(innings.balls).some((ball) => ball.overIndex === innings.oversLimit! - 1);
}

export function nextDemoCycleOpportunity(match: Pick<PredictionStateMatch, "id" | "status" | "source" | "format">, predecessor: PredictionStateMatch | null): PredictionOpportunity | null {
  if (!isDemoMatch(match.id) || match.source !== "SIMULATED" || match.format !== "T20" || match.status !== "SCHEDULED") return null;
  if (!predecessor || !isDemoMatch(predecessor.id) || predecessor.source !== "SIMULATED" || predecessor.format !== "T20") return null;
  if (predecessor.status !== "COMPLETED" && !finalSecondInningsOverStarted(predecessor)) return null;
  return { inningsNumber: 1, overIndex: 0 };
}

export type PredictionInput = { userId: string; matchId: string; inningsNumber: number; overIndex: number; bucket: ApiPredictionBucket };
export type LeaderboardRow = { displayName: string; points: number; rank: number };
export type UserPredictionRow = { id: string; innings: number; over: number; bucket: ApiPredictionBucket; points: number; status: "PENDING" | "SETTLED"; submittedAt: Date; settledAt: Date | null };
export interface PredictionRepository {
  submit(input: PredictionInput): Promise<{ id: string; inningsId: string; overIndex: number; bucket: StoredPredictionBucket; points: number; status: string; submittedAt: Date }>;
  getForUser(userId: string, matchId: string, inningsNumber: number, overIndex: number): Promise<{ matchExists: boolean; prediction: UserPredictionRow | null }>;
  leaderboard(matchId: string): Promise<LeaderboardRow[] | null>;
}

export function rankLeaderboard(totals: Array<{ userId: string; points: number }>, users: Array<{ id: string; name: string }>): LeaderboardRow[] {
  const names = new Map(users.map((user) => [user.id, user.name]));
  const ranked = totals.map((row) => ({ userId: row.userId, displayName: names.get(row.userId) ?? "Unknown fan", points: row.points }));
  ranked.sort((a, b) => b.points - a.points || (a.displayName < b.displayName ? -1 : a.displayName > b.displayName ? 1 : a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  return ranked.map(({ displayName, points }, index) => ({ displayName, points, rank: index + 1 }));
}

export class PrismaPredictionRepository implements PredictionRepository {
  constructor(private readonly db: PrismaClient) {}

  async submit(input: PredictionInput) {
    try {
      return await this.db.$transaction(async (tx) => {
        if (!await tx.match.findUnique({ where: { id: input.matchId }, select: { id: true } })) throw new PredictionRequestError("MATCH_NOT_FOUND");
        const locked = await tx.$queryRaw<Array<{ id: string; status: string; oversLimit: number | null }>>`
          SELECT "id", "status"::text AS "status", "oversLimit"
          FROM "Innings" WHERE "matchId" = ${input.matchId} AND "inningsNumber" = ${input.inningsNumber}
          FOR UPDATE
        `;
        const innings = locked[0];
        if (!innings) throw new PredictionRequestError("INNINGS_NOT_FOUND");
        if (innings.status === "COMPLETED") throw new PredictionRequestError("INNINGS_COMPLETED");
        if (innings.oversLimit !== null && input.overIndex >= innings.oversLimit) throw new PredictionRequestError("OVER_OUT_OF_RANGE");
        const firstBall = await tx.ball.findFirst({ where: { inningsId: innings.id, overIndex: input.overIndex }, select: { id: true } });
        if (firstBall) throw new PredictionRequestError("OVER_STARTED");

        // Match-row locking serializes this decision against delivery persistence, which also locks the innings then match.
        await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Match" WHERE "id" = ${input.matchId} FOR UPDATE`;
        const match = await tx.match.findUnique({
          where: { id: input.matchId },
          include: { innings: { include: { balls: { orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } } },
        }) as unknown as PredictionStateMatch | null;
        if (!match) throw new PredictionRequestError("MATCH_NOT_FOUND");

        let opportunity = nextPredictionOpportunity(match);
        if (match.status === "SCHEDULED" && isDemoMatch(match.id)) {
          opportunity = null;
        }
        if (match.status === "SCHEDULED" && isDemoMatch(match.id) && input.inningsNumber === 1 && input.overIndex === 0) {
          const liveCycle = await tx.match.findFirst({
            where: {
              id: { not: match.id },
              OR: [{ id: DEMO_MATCH_ID }, { id: { startsWith: DEMO_CYCLE_ID_PREFIX } }],
              source: "SIMULATED", format: "T20", status: "LIVE",
            },
            select: { id: true },
          });
          let predecessor: PredictionStateMatch | null = null;
          if (liveCycle) {
            await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Match" WHERE "id" = ${liveCycle.id} FOR UPDATE`;
            predecessor = await tx.match.findUnique({
              where: { id: liveCycle.id },
              include: { innings: { include: { balls: { orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } } },
            }) as unknown as PredictionStateMatch | null;
          } else {
            predecessor = await tx.match.findFirst({
              where: {
                id: { not: match.id },
                OR: [{ id: DEMO_MATCH_ID }, { id: { startsWith: DEMO_CYCLE_ID_PREFIX } }],
                source: "SIMULATED", format: "T20", status: "COMPLETED", createdAt: { lt: match.createdAt },
              },
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              include: { innings: { include: { balls: { orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } } },
            }) as unknown as PredictionStateMatch | null;
          }
          opportunity = nextDemoCycleOpportunity(match, predecessor);
        }
        if (!opportunity || opportunity.inningsNumber !== input.inningsNumber || opportunity.overIndex !== input.overIndex) {
          throw new PredictionRequestError("OPPORTUNITY_CLOSED");
        }
        return tx.prediction.create({ data: {
          userId: input.userId, matchId: input.matchId, inningsId: innings.id,
          overIndex: input.overIndex, bucket: toStoredBucket(input.bucket),
        }, select: { id: true, inningsId: true, overIndex: true, bucket: true, points: true, status: true, submittedAt: true } });
      });
    } catch (error) {
      if (error instanceof PredictionRequestError) throw error;
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
        throw new PredictionRequestError("DUPLICATE_PREDICTION");
      }
      throw error;
    }
  }

  async getForUser(userId: string, matchId: string, inningsNumber: number, overIndex: number) {
    const match = await this.db.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!match) return { matchExists: false, prediction: null };
    const innings = await this.db.innings.findUnique({ where: { matchId_inningsNumber: { matchId, inningsNumber } }, select: { id: true } });
    if (!innings) return { matchExists: true, prediction: null };
    const prediction = await this.db.prediction.findUnique({
      where: { userId_inningsId_overIndex: { userId, inningsId: innings.id, overIndex } },
      select: { id: true, overIndex: true, bucket: true, points: true, status: true, submittedAt: true, settledAt: true },
    });
    const bucket: ApiPredictionBucket | null = prediction ? (prediction.bucket === "ZERO_TO_FIVE" ? "0-5" : prediction.bucket === "SIX_TO_TEN" ? "6-10" : "11+") : null;
    return { matchExists: true, prediction: prediction && bucket ? {
      id: prediction.id, innings: inningsNumber, over: prediction.overIndex + 1,
      bucket,
      points: prediction.points, status: prediction.status, submittedAt: prediction.submittedAt, settledAt: prediction.settledAt,
    } : null };
  }

  async leaderboard(matchId: string) {
    const exists = await this.db.match.findUnique({ where: { id: matchId }, select: { id: true } });
    if (!exists) return null;
    const totals = await this.db.prediction.groupBy({
      by: ["userId"], where: { matchId }, _sum: { points: true },
    });
    if (totals.length === 0) return [];
    const users = await this.db.user.findMany({ where: { id: { in: totals.map((row) => row.userId) } }, select: { id: true, name: true } });
    return rankLeaderboard(totals.map((row) => ({ userId: row.userId, points: row._sum.points ?? 0 })), users);
  }
}
