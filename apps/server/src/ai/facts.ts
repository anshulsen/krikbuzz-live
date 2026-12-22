import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings } from "../cricket/scoring.js";
import type { PersistedDelivery } from "../cricket/types.js";

export type VerifiedFact = { factId: string; value: string | number | boolean | null; display: string };
export type MatchFactSet = { matchId: string; facts: VerifiedFact[] };

export class PrismaAiFacts {
  constructor(private readonly db: PrismaClient) {}

  async forMatch(matchId: string): Promise<MatchFactSet | null> {
    const match = await this.db.match.findUnique({
      where: { id: matchId },
      include: {
        teamA: true, teamB: true,
        innings: {
          include: { battingTeam: true, bowlingTeam: true, balls: { include: { batter: true }, orderBy: { seq: "asc" } } },
          orderBy: { inningsNumber: "asc" },
        },
      },
    });
    if (!match) return null;
    const facts: VerifiedFact[] = [];
    const add = (factId: string, value: VerifiedFact["value"], display: string) => facts.push({ factId, value, display });
    add("match.status", match.status, `Match status: ${match.status.toLowerCase()}`);
    add("match.format", match.format, `Format: ${match.format}`);
    add("match.source", match.source, `Source: ${match.source.toLowerCase()}`);
    add("match.venue", match.venue, `Venue: ${match.venue}`);
    add("match.team-a", match.teamA.name, `Team A: ${match.teamA.name}`);
    add("match.team-b", match.teamB.name, `Team B: ${match.teamB.name}`);
    if (match.resultSummary) add("match.result", match.resultSummary, `Result: ${match.resultSummary}`);
    if (match.winnerTeamId) {
      const winner = match.teamA.id === match.winnerTeamId ? match.teamA.name : match.teamB.name;
      add("match.winner", winner, `Winner: ${winner}`);
    }
    for (const innings of match.innings) {
      const score = calculateInnings(innings.balls as unknown as PersistedDelivery[], {
        oversLimit: innings.oversLimit, targetRuns: innings.targetRuns, freeHitAfterNoBall: match.format !== "TEST",
      });
      const correctedBallIds = new Set(innings.balls.map((entry) => entry.correctionOfId).filter((id): id is string => id !== null));
      const prefix = `innings-${innings.inningsNumber}`;
      add(`${prefix}.team`, innings.battingTeam.name, `Innings ${innings.inningsNumber} batting: ${innings.battingTeam.name}`);
      add(`${prefix}.runs`, score.totalRuns, `Innings ${innings.inningsNumber}: ${innings.battingTeam.name} ${score.totalRuns}/${score.wickets}`);
      add(`${prefix}.wickets`, score.wickets, `Innings ${innings.inningsNumber} wickets: ${score.wickets}`);
      add(`${prefix}.overs`, score.overs, `Innings ${innings.inningsNumber} overs: ${score.overs}`);
      if (score.runRate !== null) add(`${prefix}.run-rate`, Number(score.runRate.toFixed(2)), `Innings ${innings.inningsNumber} run rate: ${score.runRate.toFixed(2)}`);
      if (score.targetRuns !== null) add(`${prefix}.target`, score.targetRuns, `Innings ${innings.inningsNumber} target: ${score.targetRuns}`);
      if (score.runsRequired !== null) add(`${prefix}.runs-required`, score.runsRequired, `Innings ${innings.inningsNumber} runs required: ${score.runsRequired}`);
      for (const ball of innings.balls) {
        if (!ball.batter || !ball.batterRuns || correctedBallIds.has(ball.id)) continue;
        const playerId = ball.batter.id;
        const runs = score.batterRunsByPlayer[playerId] ?? 0;
        // Add one canonical aggregate per player, then update if further deliveries occur.
        const name = ball.batter.displayName ?? ball.batter.fullName;
        const id = `${prefix}.batter-${playerId}.runs`;
        const existing = facts.find((fact) => fact.factId === id);
        if (existing) {
          existing.value = runs;
          existing.display = `Innings ${innings.inningsNumber} batter ${name}: ${runs} runs`;
        } else add(id, runs, `Innings ${innings.inningsNumber} batter ${name}: ${runs} runs`);
      }
    }
    return { matchId, facts };
  }

  async forBall(matchId: string, ballId: string): Promise<{ facts: VerifiedFact[]; seq: number } | null> {
    const match = await this.db.match.findUnique({
      where: { id: matchId },
      include: {
        teamA: true, teamB: true,
        innings: {
          include: { battingTeam: true, balls: { include: { batter: true }, orderBy: { seq: "asc" } } },
          orderBy: { inningsNumber: "asc" },
        },
      },
    });
    if (!match) return null;
    for (const innings of match.innings) {
      const ball = innings.balls.find((entry) => entry.id === ballId);
      if (!ball) continue;
      const score = calculateInnings(innings.balls as unknown as PersistedDelivery[], {
        oversLimit: innings.oversLimit, targetRuns: innings.targetRuns, freeHitAfterNoBall: match.format !== "TEST",
      });
      const outcome = ball.wicketType
        ? `Wicket: ${ball.wicketType.toLowerCase().replaceAll("_", " ")}`
        : ball.extraType
          ? `${ball.extraType.toLowerCase().replaceAll("_", " ")} (${ball.extraRuns} extra${ball.extraRuns === 1 ? "" : "s"})`
          : ball.batterRuns === 0 ? "Dot ball" : `${ball.batterRuns} run${ball.batterRuns === 1 ? "" : "s"} off the bat`;
      return {
        seq: ball.seq,
        facts: [
          { factId: "ball.outcome", value: outcome, display: outcome },
          { factId: "ball.total-runs", value: ball.totalRuns, display: `Ball total: ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"}` },
          { factId: "innings.score", value: score.totalRuns, display: `${innings.battingTeam.name} ${score.totalRuns}/${score.wickets}` },
          { factId: "innings.overs", value: score.overs, display: `after ${score.overs} overs` },
        ],
      };
    }
    return null;
  }
}
