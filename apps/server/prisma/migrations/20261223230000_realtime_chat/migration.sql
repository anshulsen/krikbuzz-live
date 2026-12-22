CREATE TYPE "ChatModerationStatus" AS ENUM ('APPROVED', 'REJECTED');

CREATE TABLE "ChatMessage" (
    "id" VARCHAR(30) NOT NULL,
    "matchId" VARCHAR(30) NOT NULL,
    "userId" VARCHAR(30) NOT NULL,
    "text" VARCHAR(500) NOT NULL,
    "moderationStatus" "ChatModerationStatus" NOT NULL,
    "moderationCategory" VARCHAR(40),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ChatMessage_matchId_moderationStatus_createdAt_id_idx"
ON "ChatMessage"("matchId", "moderationStatus", "createdAt", "id");
CREATE INDEX "ChatMessage_userId_createdAt_idx"
ON "ChatMessage"("userId", "createdAt");

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_matchId_fkey"
FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
