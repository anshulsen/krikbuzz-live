import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings, effectiveDeliveryEvents } from "../cricket/scoring.js";
import { calculateScorecard } from "../cricket/scorecard.js";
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
          include: { battingTeam: true, bowlingTeam: true, balls: { include: { batter: true, bowler: true, dismissedPlayer: true, fielder: true }, orderBy: { seq: "asc" } } },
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
    if (match.currentInningsNumber !== null) add("match.current-innings", match.currentInningsNumber, `Current innings: ${match.currentInningsNumber}`);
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
      const prefix = `innings-${innings.inningsNumber}`;
      add(`${prefix}.team`, innings.battingTeam.name, `Innings ${innings.inningsNumber} batting: ${innings.battingTeam.name}`);
      add(`${prefix}.runs`, score.totalRuns, `Innings ${innings.inningsNumber}: ${innings.battingTeam.name} ${score.totalRuns}/${score.wickets}`);
      add(`${prefix}.wickets`, score.wickets, `Innings ${innings.inningsNumber} wickets: ${score.wickets}`);
      add(`${prefix}.overs`, score.overs, `Innings ${innings.inningsNumber} overs: ${score.overs}`);
      if (score.runRate !== null) add(`${prefix}.run-rate`, Number(score.runRate.toFixed(2)), `Innings ${innings.inningsNumber} run rate: ${score.runRate.toFixed(2)}`);
      if (score.targetRuns !== null) add(`${prefix}.target`, score.targetRuns, `Innings ${innings.inningsNumber} target: ${score.targetRuns}`);
      if (score.runsRequired !== null) add(`${prefix}.runs-required`, score.runsRequired, `Innings ${innings.inningsNumber} runs required: ${score.runsRequired}`);
      const playerMap = new Map(innings.balls.flatMap((ball) => [ball.batter, ball.bowler, ball.dismissedPlayer, ball.fielder]
        .filter((player): player is NonNullable<typeof player> => player !== null)
        .map((player) => [player.id, { id: player.id, name: player.displayName ?? player.fullName }] as const)));
      const card = calculateScorecard(innings.balls as unknown as PersistedDelivery[], playerMap);
      for (const player of card.batting) {
        const id = `${prefix}.batter-${player.playerId}`;
        add(`${id}.runs`, player.runs, `${player.name ?? "Player unavailable"}: ${player.runs} runs`);
        add(`${id}.balls`, player.balls, `${player.name ?? "Player unavailable"}: ${player.balls} balls faced`);
        add(`${id}.fours`, player.fours, `${player.name ?? "Player unavailable"}: ${player.fours} fours`);
        add(`${id}.sixes`, player.sixes, `${player.name ?? "Player unavailable"}: ${player.sixes} sixes`);
      }
      for (const player of card.bowling) {
        const id = `${prefix}.bowler-${player.playerId}`;
        add(`${id}.wickets`, player.wickets, `${player.name ?? "Player unavailable"}: ${player.wickets} wickets`);
        add(`${id}.runs`, player.runs, `${player.name ?? "Player unavailable"}: ${player.runs} runs conceded`);
        add(`${id}.overs`, player.overs, `${player.name ?? "Player unavailable"}: ${player.overs} overs`);
      }
      const effective = effectiveDeliveryEvents(innings.balls as unknown as PersistedDelivery[]);
      const lastOverIndex = effective.at(-1)?.overIndex;
      if (lastOverIndex !== undefined) {
        const overRuns = effective.filter((ball) => ball.overIndex === lastOverIndex).reduce((sum, ball) => sum + ball.totalRuns, 0);
        add(`${prefix}.last-over-runs`, overRuns, `Last over runs: ${overRuns}`);
      }
    }
    return { matchId, facts };
  }

  async forBall(matchId: string, ballId: string): Promise<{ facts: VerifiedFact[]; seq: number; cacheKey: string; fallbackLine: string; names: string[] } | null> {
    const ball = await this.db.ball.findUnique({ where: { id: ballId }, include: { batter: true, bowler: true } });
    if (!ball || ball.matchId !== matchId) return null;
    const batter = ball.batter?.displayName ?? ball.batter?.fullName ?? null;
    const bowler = ball.bowler?.displayName ?? ball.bowler?.fullName ?? null;
    const outcome = ball.wicketType ? `wicket ${ball.wicketType.toLowerCase().replaceAll("_", " ")}`
      : ball.extraType ? `${ball.extraType.toLowerCase().replaceAll("_", " ")} ${ball.extraRuns} extra runs`
        : ball.batterRuns === 0 ? "dot ball" : `${ball.batterRuns} batter runs`;
    const key = JSON.stringify([ball.batterId, ball.bowlerId, outcome, ball.batterRuns, ball.extraType, ball.extraRuns, ball.wicketType]);
    const names = [batter, bowler].filter((name): name is string => Boolean(name));
    const fallbackLine = ball.wicketType
      ? `${batter ?? "Batter"} dismissed: ${ball.wicketType.toLowerCase().replaceAll("_", " ")}${bowler ? `, bowled by ${bowler}` : ""}.`
      : ball.extraType ? `${batter ?? "Batter"}: ${ball.extraType.toLowerCase().replaceAll("_", " ")} for ${ball.totalRuns} team run${ball.totalRuns === 1 ? "" : "s"}.`
        : ball.batterRuns === 0 ? `${batter ?? "Batter"} scores no runs${bowler ? ` against ${bowler}` : ""}.`
          : `${batter ?? "Batter"} adds ${ball.batterRuns} run${ball.batterRuns === 1 ? "" : "s"}${bowler ? ` off ${bowler}` : ""}.`;
    return { seq: ball.seq, cacheKey: key, fallbackLine, names, facts: [
      { factId: "batter", value: batter, display: batter ?? "Batter identity unavailable" },
      { factId: "bowler", value: bowler, display: bowler ?? "Bowler identity unavailable" },
      { factId: "outcome", value: outcome, display: outcome },
    ] };
  }
}
