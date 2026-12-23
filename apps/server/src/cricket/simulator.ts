import type { PrismaClient } from "../generated/prisma/client.js";
import { calculateInnings } from "./scoring.js";
import { calculateMatchResult } from "./result.js";
import { persistDelivery, type CommittedBallEvent } from "./persistence.js";
import type { LeaderboardUpdateEvent } from "../predictions/settlement.js";
import type { DeliveryCommand, PersistedDelivery } from "./types.js";
import { atSimulatorStage } from "./simulator-diagnostics.js";

export type SimulatorContext = {
  matchId: string;
  inningsId: string;
  overIndex: number;
  deliveryIndex: number;
  batterId: string;
  nonStrikerId: string;
  bowlerId: string;
  availableBatterIds: readonly string[];
  dismissedPlayerIds: readonly string[];
};
export type RandomSource = () => number;

function choose<T>(items: readonly Weighted<T>[], random: RandomSource): T {
  const value = random();
  if (!(value >= 0 && value < 1)) throw new RangeError("RNG must return a value in [0, 1)");
  const weights = items.map((item) => item[1]);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let cursor = value * total;
  for (let i = 0; i < items.length; i += 1) {
    cursor -= weights[i]!;
    if (cursor < 0) return items[i]![0];
  }
  return items[items.length - 1]![0];
}

type Weighted<T> = readonly [T, number];
type Outcome = { runs: number; extraType: DeliveryCommand["extraType"]; extraRuns: number; legal: boolean };

/** Creates exactly one canonical event; all score effects remain the scoring engine's responsibility. */
export function generateDelivery(context: SimulatorContext, random: RandomSource = Math.random): DeliveryCommand {
  const { batterId, nonStrikerId } = context;
  if (!batterId || !nonStrikerId || batterId === nonStrikerId || !context.bowlerId) throw new Error("Simulator requires distinct batters and a bowler");
  if (!context.availableBatterIds.includes(batterId) || !context.availableBatterIds.includes(nonStrikerId)) throw new Error("Active batters must belong to the batting lineup");
  const outcome = choose<Outcome>([
    [{ runs: 0, extraType: null, extraRuns: 0, legal: true }, 0.30],
    [{ runs: 1, extraType: null, extraRuns: 0, legal: true }, 0.31],
    [{ runs: 2, extraType: null, extraRuns: 0, legal: true }, 0.10],
    [{ runs: 3, extraType: null, extraRuns: 0, legal: true }, 0.02],
    [{ runs: 4, extraType: null, extraRuns: 0, legal: true }, 0.15],
    [{ runs: 6, extraType: null, extraRuns: 0, legal: true }, 0.06],
    [{ runs: 0, extraType: "WIDE", extraRuns: 1, legal: false }, 0.035],
    [{ runs: 0, extraType: "NO_BALL", extraRuns: 1, legal: false }, 0.015],
    [{ runs: 0, extraType: "BYE", extraRuns: 1, legal: true }, 0.005],
    [{ runs: 0, extraType: "LEG_BYE", extraRuns: 1, legal: true }, 0.005],
  ], random);

  const wicket = outcome.extraType === null && outcome.runs !== 6 && random() < 0.035;
  const dismissedPlayerId = wicket ? batterId : null;
  return {
    matchId: context.matchId, inningsId: context.inningsId, overIndex: context.overIndex,
    deliveryIndex: context.deliveryIndex, batterId, nonStrikerId, bowlerId: context.bowlerId,
    batterRuns: outcome.runs, extraType: outcome.extraType, extraRuns: outcome.extraRuns,
    totalRuns: outcome.runs + outcome.extraRuns, wicketType: wicket ? "BOWLED" : null,
    dismissedPlayerId, fielderId: null, legalDelivery: outcome.legal,
    correctionOfId: null, isVoided: false,
  };
}

export type SimulatorMatch = {
  id: string; source: string; format: string; status: string; teamAId: string; teamBId: string;
  tossWinnerTeamId: string | null; tossDecision: "BAT" | "BOWL" | null;
  innings: Array<{ id: string; inningsNumber: number; battingTeamId: string; bowlingTeamId: string; status: string; oversLimit: number | null; targetRuns: number | null; balls: PersistedDelivery[] }>;
};
export type SimulatorRepository = {
  loadMatch(matchId: string): Promise<SimulatorMatch | null>;
  createInnings(input: { matchId: string; inningsNumber: number; battingTeamId: string; bowlingTeamId: string; oversLimit: number; targetRuns: number | null }): Promise<{ id: string; inningsNumber: number; battingTeamId: string; bowlingTeamId: string; status: string; oversLimit: number | null; targetRuns: number | null; balls: PersistedDelivery[] }>;
  updateInningsTarget(input: { inningsId: string; targetRuns: number }): Promise<{ id: string; inningsNumber: number; battingTeamId: string; bowlingTeamId: string; status: string; oversLimit: number | null; targetRuns: number | null; balls: PersistedDelivery[] }>;
  loadLineup(teamId: string): Promise<string[]>;
  persist(command: DeliveryCommand): Promise<unknown>;
};
export type SimulatorStepResult = { status: "DELIVERY"; delivery: DeliveryCommand } | { status: "COMPLETED"; result: ReturnType<typeof calculateMatchResult> };

function firstBattingTeam(match: SimulatorMatch) {
  if (match.tossWinnerTeamId && match.tossDecision) {
    if (match.tossDecision === "BAT") return match.tossWinnerTeamId;
    return match.tossWinnerTeamId === match.teamAId ? match.teamBId : match.teamAId;
  }
  return match.teamAId;
}

function currentBatters(events: readonly PersistedDelivery[], lineup: readonly string[], dismissed: readonly string[]) {
  const available = lineup.filter((id) => !dismissed.includes(id));
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const last = ordered.at(-1);
  if (!last) {
    if (available.length < 2) throw new Error("Batting lineup has fewer than two available players");
    return { striker: available[0]!, nonStriker: available[1]! };
  }
  let striker = last.batterId;
  let nonStriker = last.nonStrikerId;
  if (!striker || !nonStriker) throw new Error("Persisted simulator delivery is missing batter identities");
  const outId = last.wicketType ? last.dismissedPlayerId ?? striker : null;
  if (outId === striker) striker = available.find((id) => id !== nonStriker) ?? striker;
  else if (outId === nonStriker) nonStriker = available.find((id) => id !== striker) ?? nonStriker;
  // Penalty runs on wides/no-balls do not by themselves change ends.
  const completedRuns = last.batterRuns + (last.extraType === "BYE" || last.extraType === "LEG_BYE" ? last.extraRuns : 0);
  if (completedRuns % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
  const legalBalls = ordered.reduce((count, ball) => count + (ball.isVoided ? 0 : Number(ball.legalDelivery)), 0);
  if (last.legalDelivery && legalBalls % 6 === 0) [striker, nonStriker] = [nonStriker, striker];
  return { striker, nonStriker };
}

export async function runSimulatorStep(repository: SimulatorRepository, matchId: string, random: RandomSource = Math.random): Promise<SimulatorStepResult> {
  const match = await atSimulatorStage("match-loading", () => repository.loadMatch(matchId));
  if (!match) throw new Error("Match not found");
  if (match.source !== "SIMULATED" || match.format !== "T20") throw new Error("Simulator requires a SIMULATED T20 match");
  if (match.status === "COMPLETED" || match.status === "ABANDONED") return { status: "COMPLETED", result: null };
  let innings = [...match.innings].sort((a, b) => a.inningsNumber - b.inningsNumber);
  if (innings.length === 0) {
    const battingTeamId = firstBattingTeam(match);
    innings.push(await repository.createInnings({ matchId, inningsNumber: 1, battingTeamId, bowlingTeamId: battingTeamId === match.teamAId ? match.teamBId : match.teamAId, oversLimit: 20, targetRuns: null }));
  }
  let active = innings.find((entry) => entry.status !== "COMPLETED");
  if (!active && innings.length === 1) {
    const first = innings[0]!;
    const firstScore = calculateInnings(first.balls, { oversLimit: first.oversLimit ?? 20, targetRuns: first.targetRuns, freeHitAfterNoBall: true });
    if (firstScore.status !== "COMPLETED") throw new Error("First innings is not complete");
    active = await repository.createInnings({ matchId, inningsNumber: 2, battingTeamId: first.bowlingTeamId, bowlingTeamId: first.battingTeamId, oversLimit: 20, targetRuns: firstScore.totalRuns + 1 });
    innings.push(active);
  }
  if (active?.inningsNumber === 2 && active.targetRuns === null) {
    const first = innings.find((entry) => entry.inningsNumber === 1);
    if (!first || calculateInnings(first.balls, { oversLimit: first.oversLimit ?? 20, targetRuns: first.targetRuns, freeHitAfterNoBall: true }).status !== "COMPLETED") {
      throw new Error("Second innings cannot start before the first innings is complete");
    }
    active = await repository.updateInningsTarget({ inningsId: active.id, targetRuns: calculateInnings(first.balls, { oversLimit: first.oversLimit ?? 20, targetRuns: first.targetRuns, freeHitAfterNoBall: true }).totalRuns + 1 });
    innings = innings.map((entry) => entry.id === active!.id ? active! : entry);
  }
  if (!active) {
    const scores = innings.map((entry) => ({ inningsNumber: entry.inningsNumber, battingTeamId: entry.battingTeamId, projection: calculateInnings(entry.balls, { oversLimit: entry.oversLimit ?? 20, targetRuns: entry.targetRuns }) }));
    return { status: "COMPLETED", result: calculateMatchResult(match.teamAId, match.teamBId, scores) };
  }
  const lineup = await atSimulatorStage("lineup-loading", () => repository.loadLineup(active.battingTeamId));
  const dismissed = calculateInnings(active.balls, { oversLimit: active.oversLimit ?? 20, targetRuns: active.targetRuns }).dismissedPlayerIds;
  const batters = currentBatters(active.balls, lineup, dismissed);
  const bowlers = await atSimulatorStage("lineup-loading", () => repository.loadLineup(active.bowlingTeamId));
  if (!lineup.includes(batters.striker) || !lineup.includes(batters.nonStriker) || bowlers.length < 2) throw new Error("Match lineups do not contain valid active players and at least two bowlers");
  const legalBalls = calculateInnings(active.balls, { oversLimit: active.oversLimit ?? 20, targetRuns: active.targetRuns }).legalBalls;
  const overIndex = Math.floor(legalBalls / 6);
  const previous = [...active.balls].sort((a, b) => a.seq - b.seq).at(-1);
  const deliveryIndex = previous?.overIndex === overIndex ? previous.deliveryIndex + 1 : 1;
  const bowlerId = bowlers[(overIndex) % bowlers.length]!;
  const delivery = generateDelivery({ matchId, inningsId: active.id, overIndex, deliveryIndex, batterId: batters.striker, nonStrikerId: batters.nonStriker, bowlerId, availableBatterIds: lineup, dismissedPlayerIds: dismissed }, random);
  const persisted = await atSimulatorStage("delivery-persistence-transaction", () => repository.persist(delivery));
  if (persisted && typeof persisted === "object" && "matchResult" in persisted && persisted.matchResult) {
    return { status: "COMPLETED", result: persisted.matchResult as ReturnType<typeof calculateMatchResult> };
  }
  return { status: "DELIVERY", delivery };
}

export function prismaSimulatorRepository(db: PrismaClient, simulatorOwnerId?: string, onCommitted?: (event: CommittedBallEvent) => void, onPredictionsSettled?: (event: LeaderboardUpdateEvent) => void, simulatorLeaseId?: string): SimulatorRepository {
  return {
    async loadMatch(matchId) {
      const match = await db.match.findUnique({ where: { id: matchId }, include: { innings: { include: { balls: { orderBy: { seq: "asc" } } }, orderBy: { inningsNumber: "asc" } } } });
      return match as SimulatorMatch | null;
    },
    async createInnings(input) {
      return db.innings.create({ data: input, include: { balls: true } }) as never;
    },
    async updateInningsTarget(input) {
      return db.innings.update({ where: { id: input.inningsId }, data: { targetRuns: input.targetRuns }, include: { balls: { orderBy: { seq: "asc" } } } }) as never;
    },
    async loadLineup(teamId) {
      const players = await db.player.findMany({ where: { teamId }, orderBy: { id: "asc" }, take: 11, select: { id: true } });
      return players.map((player) => player.id);
    },
    persist: (command) => persistDelivery(db, command, { simulatorOwnerId, simulatorLeaseId, onCommitted, onPredictionsSettled }),
  };
}

export function simulateNextDelivery(db: PrismaClient, matchId: string, random: RandomSource = Math.random, simulatorOwnerId?: string, onCommitted?: (event: CommittedBallEvent) => void, onPredictionsSettled?: (event: LeaderboardUpdateEvent) => void, simulatorLeaseId?: string) {
  return runSimulatorStep(prismaSimulatorRepository(db, simulatorOwnerId, onCommitted, onPredictionsSettled, simulatorLeaseId), matchId, random);
}
