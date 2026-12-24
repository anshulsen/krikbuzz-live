import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings, effectiveDeliveryEvents } from "../cricket/scoring.js";
import { calculateScorecard, type ScorecardPlayer } from "../cricket/scorecard.js";
import { calculateMatchResult } from "../cricket/result.js";
import type { PersistedDelivery } from "../cricket/types.js";
import type { CommittedBallEvent } from "../cricket/persistence.js";
import { DEMO_CYCLE_ID_PREFIX, DEMO_MATCH_ID, DEMO_MATCH_ALIAS } from "../cricket/demo-seed.js";
export { DEMO_MATCH_ALIAS } from "../cricket/demo-seed.js";

type TeamRow = { id: string; name: string; shortName: string; kind: string | null; country: { id: string; name: string; code: string } | null };
function teamSummary(team: TeamRow) {
  return { id: team.id, name: team.name, shortName: team.shortName, kind: team.kind, country: team.country };
}
function playerLookup(balls: Array<{ batter: { id: string; fullName: string; displayName: string | null } | null; bowler: { id: string; fullName: string; displayName: string | null } | null; dismissedPlayer: { id: string; fullName: string; displayName: string | null } | null; fielder: { id: string; fullName: string; displayName: string | null } | null }>) {
  const players = new Map<string, ScorecardPlayer>();
  for (const ball of balls) for (const player of [ball.batter, ball.bowler, ball.dismissedPlayer, ball.fielder]) {
    if (player) players.set(player.id, { id: player.id, name: player.displayName ?? player.fullName });
  }
  return players;
}

export function canonicalMatchId(matchId: string) {
  return matchId === DEMO_MATCH_ALIAS ? DEMO_MATCH_ID : matchId;
}

export function isDemoMatchId(matchId: string) {
  return matchId === DEMO_MATCH_ID || matchId.startsWith(DEMO_CYCLE_ID_PREFIX);
}

export const REPLAY_PAGE_SIZE = 500;
export interface MatchEventSource {
  canonicalMatchId?(matchId: string): string;
  resolveMatchId?(matchId: string): Promise<string>;
  matchExists(matchId: string): Promise<boolean>;
  highWater(matchId: string): Promise<number>;
  sequenceFloor?(matchId: string, since?: number): Promise<number>;
  readPage(matchId: string, afterSeq: number, throughSeq: number, take: number): Promise<CommittedBallEvent[]>;
}

export async function readCompleteHistory(source: MatchEventSource, matchId: string, since: number) {
  const highWater = await source.highWater(matchId);
  const balls: CommittedBallEvent[] = [];
  const floor = await source.sequenceFloor?.(matchId) ?? 1;
  let cursor = Math.max(since, floor - 1);
  while (cursor < highWater) {
    const page = await source.readPage(matchId, cursor, highWater, REPLAY_PAGE_SIZE);
    if (page.length === 0) throw new Error("Persisted ball history ended before the captured high-water sequence");
    for (const event of page) {
      if ((matchId === DEMO_MATCH_ALIAS ? !isDemoMatchId(event.matchId) : event.matchId !== matchId) || event.seq <= cursor || event.seq > highWater) throw new Error("Persisted ball history page was out of order or outside the captured range");
      cursor = event.seq;
    }
    balls.push(...page);
  }
  return balls;
}

export class PrismaMatchData implements MatchEventSource {
  constructor(private readonly db: PrismaClient) {}
  canonicalMatchId(matchId: string) { return canonicalMatchId(matchId); }
  async resolveMatchId(matchId: string) {
    if (matchId !== DEMO_MATCH_ALIAS) return canonicalMatchId(matchId);
    const active = await this.db.match.findFirst({
      where: {
        OR: [{ id: DEMO_MATCH_ID }, { id: { startsWith: DEMO_CYCLE_ID_PREFIX } }],
        source: "SIMULATED", format: "T20", status: "LIVE",
      },
      select: { id: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return active?.id ?? DEMO_MATCH_ID;
  }
  async matchExists(matchId: string) {
    return (await this.db.match.findUnique({ where: { id: await this.resolveMatchId(matchId) }, select: { id: true } })) !== null;
  }
  private async demoCycleIds() {
    const matches = await this.db.match.findMany({
      where: {
        OR: [{ id: DEMO_MATCH_ID }, { id: { startsWith: DEMO_CYCLE_ID_PREFIX } }],
        source: "SIMULATED", format: "T20",
      },
      select: { id: true },
    });
    return matches.map((match) => match.id);
  }
  async highWater(matchId: string) {
    if (matchId === DEMO_MATCH_ALIAS) {
      const ids = await this.demoCycleIds();
      if (ids.length === 0) return 0;
      const aggregate = await this.db.ball.aggregate({ where: { matchId: { in: ids } }, _max: { seq: true } });
      return aggregate._max.seq ?? 0;
    }
    const match = await this.db.match.findUnique({ where: { id: await this.resolveMatchId(matchId) }, select: { nextBallSeq: true } });
    return match ? match.nextBallSeq - 1 : 0;
  }
  async sequenceFloor(matchId: string, since = 0) {
    if (matchId === DEMO_MATCH_ALIAS) {
      if (since === 0) {
        const currentId = await this.resolveMatchId(DEMO_MATCH_ALIAS);
        const [firstCurrentBall, currentMatch] = await Promise.all([
          this.db.ball.aggregate({ where: { matchId: currentId }, _min: { seq: true } }),
          this.db.match.findUnique({ where: { id: currentId }, select: { nextBallSeq: true } }),
        ]);
        return firstCurrentBall._min.seq ?? currentMatch?.nextBallSeq ?? 1;
      }
      const ids = await this.demoCycleIds();
      if (ids.length === 0) return 1;
      const firstBall = await this.db.ball.aggregate({ where: { matchId: { in: ids } }, _min: { seq: true } });
      return firstBall._min.seq ?? 1;
    }
    const persistedMatchId = await this.resolveMatchId(matchId);
    const [firstBall, match] = await Promise.all([
      this.db.ball.aggregate({ where: { matchId: persistedMatchId }, _min: { seq: true } }),
      this.db.match.findUnique({ where: { id: persistedMatchId }, select: { nextBallSeq: true } }),
    ]);
    return firstBall._min.seq ?? match?.nextBallSeq ?? 1;
  }
  async readPage(matchId: string, afterSeq: number, throughSeq: number, take: number) {
    if (matchId === DEMO_MATCH_ALIAS) {
      // A fresh viewer starts with the active cycle only; a reconnect cursor replays the full lineage.
      if (afterSeq === 0) {
        const currentId = await this.resolveMatchId(DEMO_MATCH_ALIAS);
        const balls = await this.db.ball.findMany({
          where: { matchId: currentId, seq: { gt: afterSeq, lte: throughSeq } }, orderBy: { seq: "asc" }, take,
        });
        return balls.map((ball) => ({ type: "ball" as const, matchId: ball.matchId, seq: ball.seq, ball: ball as unknown as Record<string, unknown> }));
      }
      const ids = await this.demoCycleIds();
      const balls = ids.length === 0 ? [] : await this.db.ball.findMany({
        where: { matchId: { in: ids }, seq: { gt: afterSeq, lte: throughSeq } }, orderBy: { seq: "asc" }, take,
      });
      return balls.map((ball) => ({ type: "ball" as const, matchId: ball.matchId, seq: ball.seq, ball: ball as unknown as Record<string, unknown> }));
    }
    const persistedMatchId = await this.resolveMatchId(matchId);
    const balls = await this.db.ball.findMany({
      where: { matchId: persistedMatchId, seq: { gt: afterSeq, lte: throughSeq } }, orderBy: { seq: "asc" }, take,
    });
    return balls.map((ball) => ({ type: "ball" as const, matchId: persistedMatchId, seq: ball.seq, ball: ball as unknown as Record<string, unknown> }));
  }
  async readAllAfter(matchId: string, since: number) {
    const persistedMatchId = matchId === DEMO_MATCH_ALIAS ? DEMO_MATCH_ALIAS : await this.resolveMatchId(matchId);
    return readCompleteHistory(this, persistedMatchId, since);
  }
  async list() {
    const activeDemoId = await this.resolveMatchId(DEMO_MATCH_ALIAS);
    const include = {
      teamA: { include: { country: true } },
      teamB: { include: { country: true } },
      winnerTeam: { include: { country: true } },
      innings: {
        include: {
          battingTeam: { include: { country: true } },
          bowlingTeam: { include: { country: true } },
          balls: { orderBy: { seq: "asc" as const } },
        },
        orderBy: { inningsNumber: "asc" as const },
      },
    };
    const nonDemo = { NOT: [{ id: DEMO_MATCH_ID }, { id: { startsWith: DEMO_CYCLE_ID_PREFIX } }] };
    const [activeDemo, liveOrUpcoming, recentResults] = await Promise.all([
      this.db.match.findUnique({ where: { id: activeDemoId }, include }),
      this.db.match.findMany({
        where: { ...nonDemo, status: { in: ["LIVE", "SCHEDULED"] } },
        include, orderBy: [{ scheduledStartAt: "desc" }, { id: "asc" }],
      }),
      this.db.match.findMany({
        where: { ...nonDemo, status: { in: ["COMPLETED", "ABANDONED"] } },
        include, orderBy: [{ scheduledStartAt: "desc" }, { id: "asc" }], take: 10,
      }),
    ]);
    const matches = [
      ...(activeDemo?.status === "LIVE" ? [activeDemo] : []),
      ...liveOrUpcoming,
      ...recentResults,
    ];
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
        id: match.id === activeDemoId && match.status === "LIVE" ? DEMO_MATCH_ALIAS : match.id,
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
        where: { id: await this.resolveMatchId(matchId) },
        include: {
          teamA: { include: { country: true } }, teamB: { include: { country: true } },
          innings: { include: { battingTeam: { include: { country: true } }, bowlingTeam: { include: { country: true } }, balls: { include: { batter: true, bowler: true, dismissedPlayer: true, fielder: true }, orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } },
        },
      });
      if (!match) return null;
      const nextCycle = match.source === "SIMULATED" && match.status === "LIVE"
        ? await tx.match.findFirst({
          where: { id: { startsWith: DEMO_CYCLE_ID_PREFIX }, source: "SIMULATED", format: "T20", status: "SCHEDULED", teamAId: match.teamAId, teamBId: match.teamBId },
          include: { innings: { include: { battingTeam: { include: { country: true } } }, orderBy: { inningsNumber: "asc" }, take: 1 } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        })
        : null;
      const innings = match.innings.map((entry) => ({
        id: entry.id,
        inningsNumber: entry.inningsNumber,
        battingTeam: teamSummary(entry.battingTeam),
        bowlingTeam: teamSummary(entry.bowlingTeam),
        score: calculateInnings(entry.balls as unknown as PersistedDelivery[], {
          oversLimit: entry.oversLimit, targetRuns: entry.targetRuns, freeHitAfterNoBall: match.format !== "TEST",
        }),
        scorecard: calculateScorecard(entry.balls as unknown as PersistedDelivery[], playerLookup(entry.balls)),
      }));
      const result = calculateMatchResult(match.teamAId, match.teamBId, innings.map((entry) => ({
        inningsNumber: entry.inningsNumber,
        battingTeamId: match.innings.find((raw) => raw.inningsNumber === entry.inningsNumber)!.battingTeamId,
        projection: entry.score,
      })));
      const current = innings.find((entry) => entry.inningsNumber === match.currentInningsNumber) ?? innings.find((entry) => entry.score.status !== "COMPLETED");
      let predictionOpportunity: { matchId: string; inningsId: string; inningsNumber: number; over: number; battingTeam: ReturnType<typeof teamSummary> } | null = null;
      if (current && match.status !== "COMPLETED" && match.status !== "ABANDONED") {
        const currentRow = match.innings.find((entry) => entry.id === current.id)!;
        const effective = effectiveDeliveryEvents(currentRow.balls as unknown as PersistedDelivery[]);
        const currentOverStarted = effective.some((ball) => ball.overIndex === current.score.completedOvers);
        let target = { matchId: match.id, inningsId: current.id, inningsNumber: current.inningsNumber, overIndex: current.score.completedOvers + Number(currentOverStarted), battingTeam: current.battingTeam };
        if (current.score.status === "COMPLETED" && current.inningsNumber === 1) {
          const nextInnings = innings.find((entry) => entry.inningsNumber === 2);
          if (nextInnings) target = { matchId: match.id, inningsId: nextInnings.id, inningsNumber: 2, overIndex: 0, battingTeam: nextInnings.battingTeam };
        } else if (target.overIndex >= 20 && current.inningsNumber === 1) {
          const nextInnings = innings.find((entry) => entry.inningsNumber === 2);
          if (nextInnings) target = { matchId: match.id, inningsId: nextInnings.id, inningsNumber: 2, overIndex: 0, battingTeam: nextInnings.battingTeam };
        } else if ((current.score.status === "COMPLETED" && current.inningsNumber === 2) || target.overIndex >= 20) {
          const nextInnings = nextCycle?.innings[0];
          if (nextCycle && nextInnings) target = { matchId: nextCycle.id, inningsId: nextInnings.id, inningsNumber: 1, overIndex: 0, battingTeam: teamSummary(nextInnings.battingTeam) };
        }
        if (target.overIndex < 20) predictionOpportunity = { ...target, over: target.overIndex + 1 };
      }
      return {
        match: {
          id: match.id, source: match.source, format: match.format, status: match.status,
          teamA: teamSummary(match.teamA),
          teamB: teamSummary(match.teamB),
          venue: match.venue, currentInningsNumber: match.currentInningsNumber,
          resultType: match.resultType, winnerTeamId: match.winnerTeamId, resultSummary: match.resultSummary,
          nextBallSeq: match.nextBallSeq,
          nextCycleId: nextCycle?.id ?? null,
          nextCycleInningsId: nextCycle?.innings[0]?.id ?? null,
          predictionOpportunity,
        },
        innings, result,
      };
    }, { isolationLevel: "RepeatableRead" });
  }
}
