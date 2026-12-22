import { DeliveryValidationError } from "./validation.js";
import type { InningsProjection } from "./types.js";

export type MatchInningsScore = {
  inningsNumber: number;
  battingTeamId: string;
  projection: InningsProjection;
};

export type CricketMatchResult =
  | { resultType: "TIE"; winnerTeamId: null; margin: null }
  | { resultType: "WIN"; winnerTeamId: string; margin: { type: "RUNS" | "WICKETS"; value: number } };

/** Calculates a two-innings limited-overs result after both innings are complete. */
export function calculateMatchResult(
  teamAId: string,
  teamBId: string,
  innings: readonly MatchInningsScore[],
): CricketMatchResult | null {
  if (!teamAId || !teamBId || teamAId === teamBId) {
    throw new DeliveryValidationError("A match result requires two distinct participating teams");
  }
  const first = innings.find((entry) => entry.inningsNumber === 1);
  const second = innings.find((entry) => entry.inningsNumber === 2);
  if (!first || !second || first.projection.status !== "COMPLETED" || second.projection.status !== "COMPLETED") return null;
  if (![teamAId, teamBId].includes(first.battingTeamId) || ![teamAId, teamBId].includes(second.battingTeamId)) {
    throw new DeliveryValidationError("Innings batting teams must be the match participants");
  }
  if (first.battingTeamId === second.battingTeamId) {
    throw new DeliveryValidationError("The two innings cannot have the same batting team");
  }

  if (first.projection.totalRuns === second.projection.totalRuns) {
    return { resultType: "TIE", winnerTeamId: null, margin: null };
  }
  if (second.projection.totalRuns > first.projection.totalRuns) {
    return {
      resultType: "WIN",
      winnerTeamId: second.battingTeamId,
      margin: { type: "WICKETS", value: 10 - second.projection.wickets },
    };
  }
  return {
    resultType: "WIN",
    winnerTeamId: first.battingTeamId,
    margin: { type: "RUNS", value: first.projection.totalRuns - second.projection.totalRuns },
  };
}
