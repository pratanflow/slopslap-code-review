-- CreateEnum
CREATE TYPE "ChangeRecordingFailure" AS ENUM ('off', 'nothing', 'impossible', 'script', 'ai', 'unavailable');

-- AlterEnum
ALTER TYPE "InferenceStage" ADD VALUE 'demonstration';

-- AlterEnum
ALTER TYPE "TraceOperation" ADD VALUE 'demonstration';

-- CreateTable
CREATE TABLE "ChangeRecording" (
    "reviewId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "failure" "ChangeRecordingFailure",
    "reason" TEXT,
    "title" TEXT,
    "checks" JSONB,
    "notShown" JSONB,
    "script" TEXT,
    "stubs" JSONB,
    "browser" BOOLEAN,
    "basis" TEXT,
    "isReused" BOOLEAN NOT NULL DEFAULT false,
    "image" BYTEA,
    "video" BYTEA,

    CONSTRAINT "ChangeRecording_pkey" PRIMARY KEY ("reviewId")
);

-- CreateIndex
CREATE INDEX "ChangeRecording_finishedAt_requestedAt_idx" ON "ChangeRecording"("finishedAt", "requestedAt");

-- AddForeignKey
ALTER TABLE "ChangeRecording" ADD CONSTRAINT "ChangeRecording_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

