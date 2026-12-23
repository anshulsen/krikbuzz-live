export const API_BUCKETS = ["0-5", "6-10", "11+"] as const;
export type ApiPredictionBucket = (typeof API_BUCKETS)[number];
export type StoredPredictionBucket = "ZERO_TO_FIVE" | "SIX_TO_TEN" | "ELEVEN_PLUS";
export type LeaderboardUpdateEvent = {
  type: "leaderboard_update";
  matchId: string;
  inningsId: string;
  overIndex: number;
  actualRuns: number;
  settledCount: number;
};

export function toStoredBucket(bucket: ApiPredictionBucket): StoredPredictionBucket {
  switch (bucket) {
    case "0-5": return "ZERO_TO_FIVE";
    case "6-10": return "SIX_TO_TEN";
    case "11+": return "ELEVEN_PLUS";
  }
}

export function bucketForRuns(runs: number): StoredPredictionBucket {
  if (runs <= 5) return "ZERO_TO_FIVE";
  if (runs <= 10) return "SIX_TO_TEN";
  return "ELEVEN_PLUS";
}

export function scorePrediction(predicted: StoredPredictionBucket, actualRuns: number) {
  const actual = bucketForRuns(actualRuns);
  const order: StoredPredictionBucket[] = ["ZERO_TO_FIVE", "SIX_TO_TEN", "ELEVEN_PLUS"];
  const distance = Math.abs(order.indexOf(predicted) - order.indexOf(actual));
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}

type SettlementTransaction = {
  prediction: {
    findMany(args: unknown): Promise<Array<{ id: string; bucket: StoredPredictionBucket }>>;
    updateMany(args: unknown): Promise<{ count: number }>;
  };
};

type UnbowledSettlementTransaction = {
  prediction: { updateMany(args: unknown): Promise<{ count: number }> };
};

/** Predictions for innings overs that never began settle to zero when the innings ends early. */
export async function settleUnbowledPredictionsInTransaction(
  tx: UnbowledSettlementTransaction,
  input: { matchId: string; inningsId: string; afterOverIndex: number },
) {
  const result = await tx.prediction.updateMany({
    where: { matchId: input.matchId, inningsId: input.inningsId, overIndex: { gt: input.afterOverIndex }, status: "PENDING" },
    data: { points: 0, status: "SETTLED", settledAt: new Date() },
  });
  return result.count;
}

/** Conditional state transition makes repeated settlements idempotent. */
export async function settlePredictionsInTransaction(
  tx: SettlementTransaction,
  input: { matchId: string; inningsId: string; overIndex: number; actualRuns: number },
) {
  const predictions = await tx.prediction.findMany({
    where: { matchId: input.matchId, inningsId: input.inningsId, overIndex: input.overIndex, status: "PENDING" },
    select: { id: true, bucket: true },
  });
  let settledCount = 0;
  for (const prediction of predictions) {
    const result = await tx.prediction.updateMany({
      where: { id: prediction.id, status: "PENDING" },
      data: { points: scorePrediction(prediction.bucket, input.actualRuns), status: "SETTLED", settledAt: new Date() },
    });
    settledCount += result.count;
  }
  return settledCount;
}
