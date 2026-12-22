import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings } from "../cricket/scoring.js";
import { calculateMatchResult } from "../cricket/result.js";
import type { PersistedDelivery } from "../cricket/types.js";
import type { CommittedBallEvent } from "../cricket/persistence.js";

export const REPLAY_PAGE_SIZE = 500;
export interface MatchEventSource {
  matchExists(matchId: string): Promise<boolean>;
  highWater(matchId: string): Promise<number>;
  readPage(matchId: string, afterSeq: number, throughSeq: number, take: number): Promise<CommittedBallEvent[]>;
}

export async function readCompleteHistory(source: MatchEventSource, matchId: string, since: number) {
  const highWater = await source.highWater(matchId);
  const balls: CommittedBallEvent[] = [];
  let cursor = since;
  while (cursor < highWater) {
    const page = await source.readPage(matchId, cursor, highWater, REPLAY_PAGE_SIZE);
    if (page.length === 0) throw new Error("Persisted ball history ended before the captured high-water sequence");
    for (const event of page) {
      if (event.matchId !== matchId || event.seq <= cursor || event.seq > highWater) throw new Error("Persisted ball history page was out of order or outside the captured range");
      cursor = event.seq;
    }
    balls.push(...page);
  }
  return balls;
}

export class PrismaMatchData implements MatchEventSource {
  constructor(private readonly db: PrismaClient) {}
  async matchExists(matchId: string) {
    return (await this.db.match.findUnique({ where: { id: matchId }, select: { id: true } })) !== null;
  }
  async highWater(matchId: string) {
    const result = await this.db.ball.aggregate({ where: { matchId }, _max: { seq: true } });
    return result._max.seq ?? 0;
  }
  async readPage(matchId: string, afterSeq: number, throughSeq: number, take: number) {
    const balls = await this.db.ball.findMany({
      where: { matchId, seq: { gt: afterSeq, lte: throughSeq } }, orderBy: { seq: "asc" }, take,
    });
    return balls.map((ball) => ({ type: "ball" as const, matchId, seq: ball.seq, ball: ball as unknown as Record<string, unknown> }));
  }
  async readAllAfter(matchId: string, since: number) {
    return readCompleteHistory(this, matchId, since);
  }
  async snapshot(matchId: string) {
    return this.db.$transaction(async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: matchId },
        include: {
          teamA: true, teamB: true,
          innings: { include: { battingTeam: true, bowlingTeam: true, balls: { orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } },
        },
      });
      if (!match) return null;
      const innings = match.innings.map((entry) => ({
        inningsNumber: entry.inningsNumber,
        battingTeam: { id: entry.battingTeam.id, name: entry.battingTeam.name, shortName: entry.battingTeam.shortName },
        bowlingTeam: { id: entry.bowlingTeam.id, name: entry.bowlingTeam.name, shortName: entry.bowlingTeam.shortName },
        score: calculateInnings(entry.balls as unknown as PersistedDelivery[], {
          oversLimit: entry.oversLimit, targetRuns: entry.targetRuns, freeHitAfterNoBall: match.format !== "TEST",
        }),
      }));
      const result = calculateMatchResult(match.teamAId, match.teamBId, innings.map((entry) => ({
        inningsNumber: entry.inningsNumber,
        battingTeamId: match.innings.find((raw) => raw.inningsNumber === entry.inningsNumber)!.battingTeamId,
        projection: entry.score,
      })));
      return {
        match: {
          id: match.id, source: match.source, format: match.format, status: match.status,
          teamA: { id: match.teamA.id, name: match.teamA.name, shortName: match.teamA.shortName },
          teamB: { id: match.teamB.id, name: match.teamB.name, shortName: match.teamB.shortName },
          venue: match.venue, currentInningsNumber: match.currentInningsNumber,
          resultType: match.resultType, winnerTeamId: match.winnerTeamId, resultSummary: match.resultSummary,
          nextBallSeq: match.nextBallSeq,
        },
        innings, result,
      };
    }, { isolationLevel: "RepeatableRead" });
  }
}
