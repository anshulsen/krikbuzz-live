import type { PrismaClient } from "../generated/prisma/client.js";
import type { DeliveryCommand } from "./types.js";
import { calculateInnings, calculateOver, effectiveDeliveryEvents } from "./scoring.js";
import { calculateMatchResult } from "./result.js";
import { DeliveryValidationError, validateDelivery } from "./validation.js";
import { settlePredictionsInTransaction, settleUnbowledPredictionsInTransaction, type LeaderboardUpdateEvent } from "../predictions/settlement.js";

/** Persists one delivery/correction and its derived innings status atomically. */
export type CommittedBallEvent = { type: "ball"; matchId: string; seq: number; ball: Record<string, unknown> };
export type PersistDeliveryOptions = {
  simulatorOwnerId?: string;
  simulatorLeaseId?: string;
  onCommitted?: (event: CommittedBallEvent) => void;
  onPredictionsSettled?: (event: LeaderboardUpdateEvent) => void;
};

export async function persistDelivery(db: PrismaClient, input: DeliveryCommand, options: PersistDeliveryOptions = {}) {
  const command = validateDelivery(input);

  const committed = await db.$transaction(async (tx) => {
    if (options.simulatorOwnerId) {
      const leaseId = options.simulatorLeaseId ?? command.matchId;
      const leases = await tx.$queryRaw<Array<{ ownerId: string; leaseValid: boolean }>>`
        SELECT "ownerId", "leaseUntil" > NOW() AS "leaseValid"
        FROM "SimulatorLease" WHERE "matchId" = ${leaseId} FOR UPDATE
      `;
      if (leases[0]?.ownerId !== options.simulatorOwnerId || !leases[0]?.leaseValid) {
        throw new DeliveryValidationError("Simulator no longer owns the match lease", "SIMULATOR_LEASE_LOST");
      }
    }
    const lockedInnings = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Innings" WHERE "id" = ${command.inningsId} AND "matchId" = ${command.matchId} FOR UPDATE
    `;
    if (lockedInnings.length === 0) throw new DeliveryValidationError("Innings does not belong to the requested match", "INNINGS_NOT_FOUND");
    // Updating the match row serializes sequence allocation across concurrent writers.
    const match = await tx.match.update({
      where: { id: command.matchId },
      data: { nextBallSeq: { increment: 1 } },
      select: { nextBallSeq: true, status: true, format: true, teamAId: true, teamBId: true, startedAt: true },
    });
    const seq = match.nextBallSeq - 1;

    if (match.status === "ABANDONED") {
      throw new DeliveryValidationError("Cannot append a delivery to an abandoned match", "MATCH_ABANDONED");
    }
    if (match.status === "COMPLETED" && !command.correctionOfId) {
      throw new DeliveryValidationError("Cannot append a delivery to a completed match", "MATCH_COMPLETED");
    }

    const innings = await tx.innings.findFirst({
      where: { id: command.inningsId, matchId: command.matchId },
      select: { id: true, inningsNumber: true, status: true, oversLimit: true, targetRuns: true, startedAt: true, completedAt: true },
    });
    if (!innings) throw new DeliveryValidationError("Innings does not belong to the requested match", "INNINGS_NOT_FOUND");
    if (innings.status === "COMPLETED" && !command.correctionOfId) {
      throw new DeliveryValidationError("Cannot append a delivery to a completed innings", "INNINGS_COMPLETED");
    }

    const ball = await tx.ball.create({ data: { ...command, seq } });
    const events = await tx.ball.findMany({ where: { inningsId: innings.id }, orderBy: { seq: "asc" } });
    const projection = calculateInnings(events, {
      oversLimit: innings.oversLimit,
      targetRuns: innings.targetRuns,
      freeHitAfterNoBall: match.format !== "TEST",
    });
    const overProjection = calculateOver(events, command.overIndex);
    const overCompleted = overProjection.legalBalls >= 6 || projection.status === "COMPLETED";
    let predictionSettlement: LeaderboardUpdateEvent | null = null;
    if (overCompleted) {
      const settledCount = await settlePredictionsInTransaction(tx, {
        matchId: command.matchId, inningsId: innings.id, overIndex: command.overIndex, actualRuns: overProjection.totalRuns,
      });
      if (settledCount > 0) predictionSettlement = {
        type: "leaderboard_update", matchId: command.matchId, inningsId: innings.id,
        overIndex: command.overIndex, actualRuns: overProjection.totalRuns, settledCount,
      };
    }
    if (projection.status === "COMPLETED") {
      const lastBattedOver = Math.max(-1, ...effectiveDeliveryEvents(events).map((event) => event.overIndex));
      const unbowledCount = await settleUnbowledPredictionsInTransaction(tx, { matchId: command.matchId, inningsId: innings.id, afterOverIndex: lastBattedOver });
      if (unbowledCount > 0) {
        predictionSettlement = {
          type: "leaderboard_update", matchId: command.matchId, inningsId: innings.id,
          overIndex: lastBattedOver, actualRuns: 0, settledCount: (predictionSettlement?.settledCount ?? 0) + unbowledCount,
        };
      }
    }
    const now = new Date();

    await tx.innings.update({
      where: { id: innings.id },
      data: {
        status: projection.status,
        startedAt: projection.status === "NOT_STARTED" ? null : innings.startedAt ?? now,
        completedAt: projection.status === "COMPLETED" ? innings.completedAt ?? now : null,
      },
    });

    const allInnings = await tx.innings.findMany({
      where: { matchId: command.matchId },
      include: { balls: { orderBy: { seq: "asc" } } },
      orderBy: { inningsNumber: "asc" },
    });
    const inningsScores = allInnings.map((entry) => ({
      inningsNumber: entry.inningsNumber,
      battingTeamId: entry.battingTeamId,
      projection: calculateInnings(entry.balls, {
        oversLimit: entry.oversLimit,
        targetRuns: entry.targetRuns,
        freeHitAfterNoBall: match.format !== "TEST",
      }),
    }));
    const result = calculateMatchResult(match.teamAId, match.teamBId, inningsScores);
    const currentInnings = [...inningsScores].reverse().find((entry) => entry.projection.status !== "NOT_STARTED");
    await tx.match.update({
      where: { id: command.matchId },
      data: {
        status: result ? "COMPLETED" : currentInnings ? "LIVE" : "SCHEDULED",
        currentInningsNumber: currentInnings?.inningsNumber ?? null,
        startedAt: currentInnings ? match.startedAt ?? now : null,
        completedAt: result ? now : null,
        resultType: result?.resultType ?? null,
        winnerTeamId: result?.winnerTeamId ?? null,
      },
    });

    return { seq, projection, matchResult: result, ball: ball as unknown as Record<string, unknown>, predictionSettlement };
  });
  if (options.onCommitted) {
    try {
      options.onCommitted({ type: "ball", matchId: command.matchId, seq: committed.seq, ball: committed.ball });
    } catch (error) {
      console.error("Committed ball publication failed", { matchId: command.matchId, seq: committed.seq, name: error instanceof Error ? error.name : "UnknownError" });
    }
  }
  if (committed.predictionSettlement && options.onPredictionsSettled) {
    try { options.onPredictionsSettled(committed.predictionSettlement); }
    catch (error) {
      console.error("Committed prediction settlement publication failed", { matchId: command.matchId, overIndex: committed.predictionSettlement.overIndex, name: error instanceof Error ? error.name : "UnknownError" });
    }
  }
  return committed;
}
