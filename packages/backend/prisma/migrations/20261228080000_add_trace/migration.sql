-- CreateEnum
CREATE TYPE "TraceOperation" AS ENUM ('debounce', 'dispatch', 'queue', 'context', 'candidates', 'verification', 'comparison', 'summary', 'inlineComments', 'attempt');

-- CreateEnum
CREATE TYPE "TraceOutcome" AS ENUM ('succeeded', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "FailureCategory" AS ENUM ('githubUnavailable', 'githubRejected', 'inferenceUnavailable', 'unroutable', 'unusable', 'rejected', 'interrupted', 'unexpected');

-- AlterTable
ALTER TABLE "PullRequest" ADD COLUMN     "requestId" TEXT,
ADD COLUMN     "triggeredAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "requestId" TEXT;

-- CreateTable
CREATE TABLE "TraceEvent" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "operation" "TraceOperation" NOT NULL,
    "outcome" "TraceOutcome" NOT NULL,
    "category" "FailureCategory",
    "startedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TraceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TraceEvent_reviewId_startedAt_idx" ON "TraceEvent"("reviewId", "startedAt");

-- CreateIndex
CREATE INDEX "Review_requestId_idx" ON "Review"("requestId");

-- AddForeignKey
ALTER TABLE "TraceEvent" ADD CONSTRAINT "TraceEvent_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;
