-- CreateEnum
CREATE TYPE "ReviewTrigger" AS ENUM ('event', 'manual');

-- AlterTable
ALTER TABLE "InferenceUsage" ADD COLUMN     "promptVersion" TEXT;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "trigger" "ReviewTrigger";

-- CreateTable
CREATE TABLE "MetricDay" (
    "day" DATE NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MetricDay_pkey" PRIMARY KEY ("day")
);

-- CreateIndex
CREATE INDEX "InferenceUsage_createdAt_idx" ON "InferenceUsage"("createdAt");

-- CreateIndex
CREATE INDEX "Review_finishedAt_idx" ON "Review"("finishedAt");

-- CreateIndex
CREATE INDEX "TraceEvent_finishedAt_idx" ON "TraceEvent"("finishedAt");
