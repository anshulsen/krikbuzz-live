CREATE TYPE "AiCommentaryStatus" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED', 'SUPERSEDED');
CREATE TYPE "AiContentSource" AS ENUM ('GEMINI', 'LOCAL_FALLBACK');

CREATE TABLE "AiCommentary" (
    "id" VARCHAR(30) NOT NULL,
    "matchId" VARCHAR(30) NOT NULL,
    "ballId" VARCHAR(30) NOT NULL,
    "status" "AiCommentaryStatus" NOT NULL DEFAULT 'PENDING',
    "text" VARCHAR(240),
    "source" "AiContentSource",
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMPTZ(6),
    "failureClass" VARCHAR(40),
    "supersededAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiCommentary_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiCommentary_ballId_key" ON "AiCommentary"("ballId");
CREATE INDEX "AiCommentary_status_nextAttemptAt_createdAt_idx" ON "AiCommentary"("status", "nextAttemptAt", "createdAt");
CREATE INDEX "AiCommentary_matchId_status_createdAt_idx" ON "AiCommentary"("matchId", "status", "createdAt");

ALTER TABLE "AiCommentary" ADD CONSTRAINT "AiCommentary_matchId_fkey"
FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiCommentary" ADD CONSTRAINT "AiCommentary_ballId_fkey"
FOREIGN KEY ("ballId") REFERENCES "Ball"("id") ON DELETE CASCADE ON UPDATE CASCADE;
