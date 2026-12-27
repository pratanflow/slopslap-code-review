-- CreateEnum
CREATE TYPE "AlertKind" AS ENUM ('blockedRoute', 'lateRecovery');

-- CreateTable
CREATE TABLE "Alert" (
    "id" TEXT NOT NULL,
    "kind" "AlertKind" NOT NULL,
    "reviewId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "operation" "TraceOperation" NOT NULL,
    "category" "FailureCategory" NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailedAt" TIMESTAMP(3),

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AvailabilityCheck" (
    "minute" TIMESTAMP(3) NOT NULL,
    "dashboard" BOOLEAN NOT NULL,
    "reviews" BOOLEAN NOT NULL,

    CONSTRAINT "AvailabilityCheck_pkey" PRIMARY KEY ("minute")
);

-- CreateIndex
CREATE INDEX "Alert_createdAt_idx" ON "Alert"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Alert_reviewId_attempt_kind_key" ON "Alert"("reviewId", "attempt", "kind");

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "Review"("id") ON DELETE CASCADE ON UPDATE CASCADE;

