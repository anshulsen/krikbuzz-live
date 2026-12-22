-- CreateEnum
CREATE TYPE "MatchSource" AS ENUM ('OFFICIAL', 'SIMULATED', 'HISTORICAL');

-- CreateEnum
CREATE TYPE "MatchFormat" AS ENUM ('T20', 'ODI', 'TEST');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('SCHEDULED', 'LIVE', 'COMPLETED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "MatchResultType" AS ENUM ('WIN', 'TIE', 'DRAW', 'NO_RESULT');

-- CreateEnum
CREATE TYPE "TossDecision" AS ENUM ('BAT', 'BOWL');

-- CreateEnum
CREATE TYPE "InningsStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ExtraType" AS ENUM ('WIDE', 'NO_BALL', 'BYE', 'LEG_BYE', 'PENALTY');

-- CreateEnum
CREATE TYPE "WicketType" AS ENUM ('BOWLED', 'CAUGHT', 'LBW', 'STUMPED', 'RUN_OUT', 'HIT_WICKET', 'OBSTRUCTING_FIELD', 'HIT_BALL_TWICE', 'RETIRED_OUT', 'TIMED_OUT', 'OTHER');

-- CreateTable
CREATE TABLE "Country" (
    "id" VARCHAR(30) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "code" VARCHAR(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Country_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Team" (
    "id" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "shortName" VARCHAR(20) NOT NULL,
    "countryId" VARCHAR(30),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Player" (
    "id" VARCHAR(30) NOT NULL,
    "fullName" VARCHAR(120) NOT NULL,
    "displayName" VARCHAR(80),
    "teamId" VARCHAR(30),
    "countryId" VARCHAR(30),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Player_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Series" (
    "id" VARCHAR(30) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "season" VARCHAR(40),
    "countryId" VARCHAR(30),
    "startsAt" TIMESTAMPTZ(6),
    "endsAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" VARCHAR(30) NOT NULL,
    "source" "MatchSource" NOT NULL,
    "format" "MatchFormat" NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'SCHEDULED',
    "teamAId" VARCHAR(30) NOT NULL,
    "teamBId" VARCHAR(30) NOT NULL,
    "seriesId" VARCHAR(30),
    "venue" VARCHAR(180) NOT NULL,
    "scheduledStartAt" TIMESTAMPTZ(6),
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "tossWinnerTeamId" VARCHAR(30),
    "tossDecision" "TossDecision",
    "currentInningsNumber" INTEGER,
    "resultType" "MatchResultType",
    "winnerTeamId" VARCHAR(30),
    "resultSummary" VARCHAR(300),
    "nextBallSeq" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Innings" (
    "id" VARCHAR(30) NOT NULL,
    "matchId" VARCHAR(30) NOT NULL,
    "inningsNumber" INTEGER NOT NULL,
    "battingTeamId" VARCHAR(30) NOT NULL,
    "bowlingTeamId" VARCHAR(30) NOT NULL,
    "status" "InningsStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "oversLimit" INTEGER,
    "targetRuns" INTEGER,
    "targetOvers" INTEGER,
    "startedAt" TIMESTAMPTZ(6),
    "completedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "Innings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ball" (
    "id" VARCHAR(30) NOT NULL,
    "matchId" VARCHAR(30) NOT NULL,
    "inningsId" VARCHAR(30) NOT NULL,
    "seq" INTEGER NOT NULL,
    "overIndex" INTEGER NOT NULL,
    "deliveryIndex" INTEGER NOT NULL,
    "batterId" VARCHAR(30),
    "nonStrikerId" VARCHAR(30),
    "bowlerId" VARCHAR(30),
    "batterRuns" INTEGER NOT NULL DEFAULT 0,
    "extraType" "ExtraType",
    "extraRuns" INTEGER NOT NULL DEFAULT 0,
    "totalRuns" INTEGER NOT NULL,
    "wicketType" "WicketType",
    "dismissedPlayerId" VARCHAR(30),
    "fielderId" VARCHAR(30),
    "legalDelivery" BOOLEAN NOT NULL DEFAULT true,
    "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceProvider" VARCHAR(80),
    "sourceEventId" VARCHAR(160),
    "sourceDetails" JSONB,
    "correctionOfId" VARCHAR(30),
    "isVoided" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Ball_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Country_name_key" ON "Country"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Country_code_key" ON "Country"("code");

-- CreateIndex
CREATE INDEX "Team_countryId_idx" ON "Team"("countryId");

-- CreateIndex
CREATE UNIQUE INDEX "Team_countryId_name_key" ON "Team"("countryId", "name");

-- CreateIndex
CREATE INDEX "Player_teamId_idx" ON "Player"("teamId");

-- CreateIndex
CREATE INDEX "Player_countryId_idx" ON "Player"("countryId");

-- CreateIndex
CREATE INDEX "Player_fullName_idx" ON "Player"("fullName");

-- CreateIndex
CREATE INDEX "Series_countryId_idx" ON "Series"("countryId");

-- CreateIndex
CREATE INDEX "Series_startsAt_idx" ON "Series"("startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Series_name_season_key" ON "Series"("name", "season");

-- CreateIndex
CREATE INDEX "Match_status_scheduledStartAt_idx" ON "Match"("status", "scheduledStartAt");

-- CreateIndex
CREATE INDEX "Match_source_status_idx" ON "Match"("source", "status");

-- CreateIndex
CREATE INDEX "Match_teamAId_scheduledStartAt_idx" ON "Match"("teamAId", "scheduledStartAt");

-- CreateIndex
CREATE INDEX "Match_teamBId_scheduledStartAt_idx" ON "Match"("teamBId", "scheduledStartAt");

-- CreateIndex
CREATE INDEX "Match_seriesId_idx" ON "Match"("seriesId");

-- CreateIndex
CREATE INDEX "Innings_matchId_status_idx" ON "Innings"("matchId", "status");

-- CreateIndex
CREATE INDEX "Innings_battingTeamId_idx" ON "Innings"("battingTeamId");

-- CreateIndex
CREATE INDEX "Innings_bowlingTeamId_idx" ON "Innings"("bowlingTeamId");

-- CreateIndex
CREATE UNIQUE INDEX "Innings_matchId_inningsNumber_key" ON "Innings"("matchId", "inningsNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Innings_matchId_id_key" ON "Innings"("matchId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_correctionOfId_key" ON "Ball"("correctionOfId");

-- CreateIndex
CREATE INDEX "Ball_inningsId_seq_idx" ON "Ball"("inningsId", "seq");

-- CreateIndex
CREATE INDEX "Ball_inningsId_overIndex_deliveryIndex_idx" ON "Ball"("inningsId", "overIndex", "deliveryIndex");

-- CreateIndex
CREATE INDEX "Ball_batterId_idx" ON "Ball"("batterId");

-- CreateIndex
CREATE INDEX "Ball_bowlerId_idx" ON "Ball"("bowlerId");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_seq_key" ON "Ball"("matchId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_sourceProvider_sourceEventId_key" ON "Ball"("matchId", "sourceProvider", "sourceEventId");

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Player" ADD CONSTRAINT "Player_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Series" ADD CONSTRAINT "Series_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_teamAId_fkey" FOREIGN KEY ("teamAId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_teamBId_fkey" FOREIGN KEY ("teamBId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_tossWinnerTeamId_fkey" FOREIGN KEY ("tossWinnerTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Match" ADD CONSTRAINT "Match_winnerTeamId_fkey" FOREIGN KEY ("winnerTeamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_battingTeamId_fkey" FOREIGN KEY ("battingTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_bowlingTeamId_fkey" FOREIGN KEY ("bowlingTeamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_matchId_inningsId_fkey" FOREIGN KEY ("matchId", "inningsId") REFERENCES "Innings"("matchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_batterId_fkey" FOREIGN KEY ("batterId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_nonStrikerId_fkey" FOREIGN KEY ("nonStrikerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_bowlerId_fkey" FOREIGN KEY ("bowlerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_dismissedPlayerId_fkey" FOREIGN KEY ("dismissedPlayerId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_fielderId_fkey" FOREIGN KEY ("fielderId") REFERENCES "Player"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_correctionOfId_fkey" FOREIGN KEY ("correctionOfId") REFERENCES "Ball"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Keep invalid state and run combinations out of the event log.
ALTER TABLE "Country" ADD CONSTRAINT "Country_code_nonempty_check" CHECK (length(trim("code")) > 0);
ALTER TABLE "Team" ADD CONSTRAINT "Team_name_nonempty_check" CHECK (length(trim("name")) > 0);
ALTER TABLE "Match" ADD CONSTRAINT "Match_distinct_teams_check" CHECK ("teamAId" <> "teamBId");
ALTER TABLE "Match" ADD CONSTRAINT "Match_next_ball_seq_positive_check" CHECK ("nextBallSeq" > 0);
ALTER TABLE "Match" ADD CONSTRAINT "Match_current_innings_positive_check" CHECK ("currentInningsNumber" IS NULL OR "currentInningsNumber" > 0);
ALTER TABLE "Match" ADD CONSTRAINT "Match_winner_is_participant_check" CHECK ("winnerTeamId" IS NULL OR "winnerTeamId" IN ("teamAId", "teamBId"));
ALTER TABLE "Match" ADD CONSTRAINT "Match_toss_winner_is_participant_check" CHECK ("tossWinnerTeamId" IS NULL OR "tossWinnerTeamId" IN ("teamAId", "teamBId"));
ALTER TABLE "Match" ADD CONSTRAINT "Match_result_winner_check" CHECK (("resultType" IS NULL AND "winnerTeamId" IS NULL) OR ("resultType" = 'WIN' AND "winnerTeamId" IS NOT NULL) OR ("resultType" IN ('TIE', 'DRAW', 'NO_RESULT') AND "winnerTeamId" IS NULL));
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_number_positive_check" CHECK ("inningsNumber" > 0);
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_distinct_teams_check" CHECK ("battingTeamId" <> "bowlingTeamId");
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_overs_limit_positive_check" CHECK ("oversLimit" IS NULL OR "oversLimit" > 0);
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_target_positive_check" CHECK ("targetRuns" IS NULL OR "targetRuns" > 0);
ALTER TABLE "Innings" ADD CONSTRAINT "Innings_date_order_check" CHECK ("startedAt" IS NULL OR "completedAt" IS NULL OR "completedAt" >= "startedAt");
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_seq_positive_check" CHECK ("seq" > 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_over_index_nonnegative_check" CHECK ("overIndex" >= 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_delivery_index_positive_check" CHECK ("deliveryIndex" > 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_run_values_nonnegative_check" CHECK ("batterRuns" >= 0 AND "extraRuns" >= 0 AND "totalRuns" >= 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_total_runs_check" CHECK ("totalRuns" = "batterRuns" + "extraRuns");
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_wide_no_ball_illegal_check" CHECK ("extraType" NOT IN ('WIDE', 'NO_BALL') OR NOT "legalDelivery");
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_wide_no_ball_extra_positive_check" CHECK ("extraType" NOT IN ('WIDE', 'NO_BALL') OR "extraRuns" > 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_bye_batter_runs_check" CHECK ("extraType" NOT IN ('BYE', 'LEG_BYE') OR "batterRuns" = 0);
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_source_identity_pair_check" CHECK (("sourceProvider" IS NULL) = ("sourceEventId" IS NULL));
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_void_correction_check" CHECK (NOT "isVoided" OR ("correctionOfId" IS NOT NULL AND "batterRuns" = 0 AND "extraRuns" = 0 AND "totalRuns" = 0 AND "wicketType" IS NULL));

