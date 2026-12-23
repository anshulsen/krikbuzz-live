import { effectiveDeliveryEvents } from "./scoring.js";
import type { PersistedDelivery, WicketType } from "./types.js";

export type ScorecardPlayer = { id: string; name: string | null };
export type BattingFigure = {
  playerId: string; name: string | null; dismissal: string | null; runs: number; balls: number;
  fours: number; sixes: number; strikeRate: number | null;
};
export type BowlingFigure = {
  playerId: string; name: string | null; legalBalls: number; overs: string; maidens: number;
  runs: number; wickets: number; economy: number | null;
};
export type FallOfWicket = { wicket: number; playerId: string | null; playerName: string | null; score: number; overs: string };
export type InningsScorecard = { batting: BattingFigure[]; bowling: BowlingFigure[]; fallOfWickets: FallOfWicket[] };

const bowlerWickets = new Set<WicketType>(["BOWLED", "CAUGHT", "LBW", "STUMPED", "HIT_WICKET"]);
const oversText = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;

/** Derives player figures only from correction-resolved persisted delivery events. */
export function calculateScorecard(events: readonly PersistedDelivery[], players: ReadonlyMap<string, ScorecardPlayer>): InningsScorecard {
  const batting = new Map<string, { runs: number; balls: number; fours: number; sixes: number; dismissal: string | null }>();
  const bowling = new Map<string, { legalBalls: number; maidens: number; runs: number; wickets: number }>();
  const overBowling = new Map<string, { bowlerId: string; legalBalls: number; runs: number }>();
  const fallOfWickets: FallOfWicket[] = [];
  let totalRuns = 0;

  for (const ball of effectiveDeliveryEvents(events)) {
    totalRuns += ball.totalRuns;
    if (ball.batterId) {
      const figure = batting.get(ball.batterId) ?? { runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null };
      figure.runs += ball.batterRuns;
      if (ball.extraType !== "WIDE") figure.balls += 1;
      if (ball.batterRuns === 4) figure.fours += 1;
      if (ball.batterRuns === 6) figure.sixes += 1;
      batting.set(ball.batterId, figure);
      if (ball.wicketType && ball.dismissedPlayerId) {
        const dismissed = batting.get(ball.dismissedPlayerId) ?? { runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null };
        const bowlerName = ball.bowlerId ? players.get(ball.bowlerId)?.name : null;
        const fielderName = ball.fielderId ? players.get(ball.fielderId)?.name : null;
        dismissed.dismissal = ball.wicketType === "CAUGHT" && fielderName
          ? `c ${fielderName}${bowlerName ? ` b ${bowlerName}` : ""}`
          : ball.wicketType === "RUN_OUT" && fielderName ? `run out (${fielderName})`
            : ["BOWLED", "LBW", "STUMPED", "HIT_WICKET"].includes(ball.wicketType) && bowlerName
              ? `${ball.wicketType.toLowerCase().replaceAll("_", " ")} b ${bowlerName}`
              : ball.wicketType.toLowerCase().replaceAll("_", " ");
        batting.set(ball.dismissedPlayerId, dismissed);
        fallOfWickets.push({ wicket: fallOfWickets.length + 1, playerId: ball.dismissedPlayerId, playerName: players.get(ball.dismissedPlayerId)?.name ?? null, score: totalRuns, overs: `${ball.overIndex}.${ball.deliveryIndex}` });
      }
    }
    if (ball.nonStrikerId && !batting.has(ball.nonStrikerId)) {
      batting.set(ball.nonStrikerId, { runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null });
    }
    if (ball.bowlerId) {
      const figure = bowling.get(ball.bowlerId) ?? { legalBalls: 0, maidens: 0, runs: 0, wickets: 0 };
      const overKey = `${ball.overIndex}:${ball.bowlerId}`;
      const over = overBowling.get(overKey) ?? { bowlerId: ball.bowlerId, legalBalls: 0, runs: 0 };
      if (ball.legalDelivery) { figure.legalBalls += 1; over.legalBalls += 1; }
      const conceded = ball.batterRuns + (ball.extraType === "WIDE" || ball.extraType === "NO_BALL" ? ball.extraRuns : 0);
      figure.runs += conceded; over.runs += conceded;
      if (ball.wicketType && bowlerWickets.has(ball.wicketType)) figure.wickets += 1;
      bowling.set(ball.bowlerId, figure); overBowling.set(overKey, over);
    }
  }
  for (const over of overBowling.values()) if (over.legalBalls === 6 && over.runs === 0) bowling.get(over.bowlerId)!.maidens += 1;

  const battingRows = [...batting.entries()].map(([playerId, figure]) => ({
    playerId, name: players.get(playerId)?.name ?? null, ...figure,
    strikeRate: figure.balls ? Number((figure.runs * 100 / figure.balls).toFixed(2)) : null,
  }));
  const bowlingRows = [...bowling.entries()].map(([playerId, figure]) => ({
    playerId, name: players.get(playerId)?.name ?? null, ...figure, overs: oversText(figure.legalBalls),
    economy: figure.legalBalls ? Number((figure.runs * 6 / figure.legalBalls).toFixed(2)) : null,
  }));
  return { batting: battingRows, bowling: bowlingRows, fallOfWickets };
}
