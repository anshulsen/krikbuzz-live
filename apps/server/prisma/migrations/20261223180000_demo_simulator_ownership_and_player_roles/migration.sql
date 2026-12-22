CREATE TYPE "PlayerRole" AS ENUM ('BATTER', 'WICKET_KEEPER', 'ALL_ROUNDER', 'BOWLER');

ALTER TABLE "Player"
ADD COLUMN "role" "PlayerRole" NOT NULL DEFAULT 'BATTER';

CREATE TABLE "SimulatorLease" (
    "matchId" VARCHAR(30) NOT NULL,
    "ownerId" VARCHAR(80) NOT NULL,
    "leaseUntil" TIMESTAMPTZ(6) NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "SimulatorLease_pkey" PRIMARY KEY ("matchId")
);

ALTER TABLE "SimulatorLease"
ADD CONSTRAINT "SimulatorLease_matchId_fkey"
FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "SimulatorLease_leaseUntil_idx" ON "SimulatorLease"("leaseUntil");
