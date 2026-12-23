import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings } from "../cricket/scoring.js";
import { calculateMatchResult } from "../cricket/result.js";
import type { PersistedDelivery } from "../cricket/types.js";
import type { CommittedBallEvent } from "../cricket/persistence.js";
import { DEMO_MATCH_ID } from "../cricket/demo-seed.js";

type TeamRow = { id: string; name: string; shortName: string; kind: string | null; country: { id: string; name: string; code: string } | null };
function teamSummary(team: TeamRow) {
  return { id: team.id, name: team.name, shortName: team.shortName, kind: team.kind, country: team.country };
}

export const DEMO_MATCH_ALIAS = "demo";

export function canonicalMatchId(matchId: string) {
  return matchId === DEMO_MATCH_ALIAS ? DEMO_MATCH_ID : matchId;
}

export const REPLAY_PAGE_SIZE = 500;
export interface MatchEventSource {
  canonicalMatchId?(matchId: string): string;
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
  canonicalMatchId(matchId: string) { return canonicalMatchId(matchId); }
  async matchExists(matchId: string) {
    return (await this.db.match.findUnique({ where: { id: canonicalMatchId(matchId) }, select: { id: true } })) !== null;
  }
  async highWater(matchId: string) {
    const result = await this.db.ball.aggregate({ where: { matchId: canonicalMatchId(matchId) }, _max: { seq: true } });
    return result._max.seq ?? 0;
  }
  async readPage(matchId: string, afterSeq: number, throughSeq: number, take: number) {
    const persistedMatchId = canonicalMatchId(matchId);
    const balls = await this.db.ball.findMany({
      where: { matchId: persistedMatchId, seq: { gt: afterSeq, lte: throughSeq } }, orderBy: { seq: "asc" }, take,
    });
    return balls.map((ball) => ({ type: "ball" as const, matchId: persistedMatchId, seq: ball.seq, ball: ball as unknown as Record<string, unknown> }));
  }
  async readAllAfter(matchId: string, since: number) {
    const persistedMatchId = canonicalMatchId(matchId);
    return readCompleteHistory(this, persistedMatchId, since);
  }
  async list() {
    const matches = await this.db.match.findMany({
      include: {
        teamA: { include: { country: true } },
        teamB: { include: { country: true } },
        winnerTeam: { include: { country: true } },
        innings: {
          include: {
            battingTeam: { include: { country: true } },
            bowlingTeam: { include: { country: true } },
            balls: { orderBy: { seq: "asc" } },
          },
          orderBy: { inningsNumber: "asc" },
        },
      },
      orderBy: [{ scheduledStartAt: "desc" }, { id: "asc" }],
    });
    return matches.map((match) => {
      const innings = match.innings.map((entry) => ({
        inningsNumber: entry.inningsNumber,
        battingTeam: teamSummary(entry.battingTeam),
        bowlingTeam: teamSummary(entry.bowlingTeam),
        score: calculateInnings(entry.balls as unknown as PersistedDelivery[], {
          oversLimit: entry.oversLimit,
          targetRuns: entry.targetRuns,
          freeHitAfterNoBall: match.format !== "TEST",
        }),
      }));
      const result = calculateMatchResult(match.teamAId, match.teamBId, innings.map((entry) => ({
        inningsNumber: entry.inningsNumber,
        battingTeamId: match.innings.find((raw) => raw.inningsNumber === entry.inningsNumber)!.battingTeamId,
        projection: entry.score,
      })));
      return {
        id: match.id,
        source: match.source,
        format: match.format,
        status: match.status,
        teamA: teamSummary(match.teamA),
        teamB: teamSummary(match.teamB),
        venue: match.venue,
        scheduledStartAt: match.scheduledStartAt,
        currentInningsNumber: match.currentInningsNumber,
        latestBallSeq: Math.max(0, match.nextBallSeq - 1),
        innings,
        resultType: match.resultType,
        winnerTeam: match.winnerTeam ? teamSummary(match.winnerTeam) : null,
        resultSummary: match.resultSummary,
        result,
      };
    });
  }
  async snapshot(matchId: string) {
    return this.db.$transaction(async (tx) => {
      const match = await tx.match.findUnique({
        where: { id: canonicalMatchId(matchId) },
        include: {
          teamA: { include: { country: true } }, teamB: { include: { country: true } },
          innings: { include: { battingTeam: { include: { country: true } }, bowlingTeam: { include: { country: true } }, balls: { orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } },
        },
      });
      if (!match) return null;
      const innings = match.innings.map((entry) => ({
        id: entry.id,
        inningsNumber: entry.inningsNumber,
        battingTeam: teamSummary(entry.battingTeam),
        bowlingTeam: teamSummary(entry.bowlingTeam),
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
          teamA: teamSummary(match.teamA),
          teamB: teamSummary(match.teamB),
          venue: match.venue, currentInningsNumber: match.currentInningsNumber,
          resultType: match.resultType, winnerTeamId: match.winnerTeamId, resultSummary: match.resultSummary,
          nextBallSeq: match.nextBallSeq,
        },
        innings, result,
      };
    }, { isolationLevel: "RepeatableRead" });
  }
}
