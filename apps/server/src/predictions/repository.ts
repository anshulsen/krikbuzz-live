import type { PrismaClient } from "../generated/prisma/client.js";
import { toStoredBucket, type ApiPredictionBucket, type StoredPredictionBucket } from "./settlement.js";

export class PredictionRequestError extends Error {
  constructor(readonly code: "MATCH_NOT_FOUND" | "INNINGS_NOT_FOUND" | "INNINGS_COMPLETED" | "OVER_OUT_OF_RANGE" | "OVER_STARTED" | "DUPLICATE_PREDICTION") {
    super(code);
    this.name = "PredictionRequestError";
  }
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
      id: prediction.id, innings: inningsNumber, over: prediction.overIndex,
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
