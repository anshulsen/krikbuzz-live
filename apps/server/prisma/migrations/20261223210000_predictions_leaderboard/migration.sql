CREATE TYPE "PredictionBucket" AS ENUM ('ZERO_TO_FIVE', 'SIX_TO_TEN', 'ELEVEN_PLUS');
CREATE TYPE "PredictionStatus" AS ENUM ('PENDING', 'SETTLED');

CREATE TABLE "Prediction" (
    "id" VARCHAR(30) NOT NULL,
    "userId" VARCHAR(30) NOT NULL,
    "matchId" VARCHAR(30) NOT NULL,
    "inningsId" VARCHAR(30) NOT NULL,
    "overIndex" INTEGER NOT NULL,
    "bucket" "PredictionBucket" NOT NULL,
    "points" INTEGER NOT NULL DEFAULT 0,
    "status" "PredictionStatus" NOT NULL DEFAULT 'PENDING',
    "submittedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" TIMESTAMPTZ(6),
    CONSTRAINT "Prediction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Prediction_userId_inningsId_overIndex_key"
ON "Prediction"("userId", "inningsId", "overIndex");
CREATE INDEX "Prediction_matchId_overIndex_status_idx"
ON "Prediction"("matchId", "overIndex", "status");
CREATE INDEX "Prediction_matchId_userId_idx"
ON "Prediction"("matchId", "userId");

ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_matchId_fkey"
FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_inningsId_fkey"
FOREIGN KEY ("inningsId") REFERENCES "Innings"("id") ON DELETE CASCADE ON UPDATE CASCADE;
