-- CreateEnum
CREATE TYPE "FindingKind" AS ENUM ('defect', 'advisory');

-- CreateEnum
CREATE TYPE "FindingOutcome" AS ENUM ('valid', 'invalid', 'unresolved');

-- CreateEnum
CREATE TYPE "InferenceStage" AS ENUM ('candidates', 'verification');

-- CreateTable
CREATE TABLE "ReviewedBundle" (
    "id" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "paths" JSONB NOT NULL,
    "gaps" JSONB NOT NULL,
    "unsupported" INTEGER NOT NULL,
    "promptVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReviewedBundle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Finding" (
    "id" TEXT NOT NULL,
    "bundleId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "kind" "FindingKind" NOT NULL,
    "candidate" JSONB NOT NULL,
    "outcome" "FindingOutcome",
    "assessments" INTEGER NOT NULL DEFAULT 0,
    "firstVerdict" JSONB,
    "evidence" JSONB,
    "question" TEXT,
    "promptVersion" TEXT,

    CONSTRAINT "Finding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InferenceUsage" (
    "generationId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "stage" "InferenceStage" NOT NULL,
    "requestedModel" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "provider" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "cost" DECIMAL(65,30),
    "durationMs" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InferenceUsage_pkey" PRIMARY KEY ("generationId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ReviewedBundle_reviewId_key_key" ON "ReviewedBundle"("reviewId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Finding_bundleId_position_key" ON "Finding"("bundleId", "position");

-- CreateIndex
CREATE INDEX "InferenceUsage_reviewId_idx" ON "InferenceUsage"("reviewId");

-- AddForeignKey
ALTER TABLE "ReviewedBundle" ADD CONSTRAINT "ReviewedBundle_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_bundleId_fkey" FOREIGN KEY ("bundleId") REFERENCES "ReviewedBundle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InferenceUsage" ADD CONSTRAINT "InferenceUsage_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;
