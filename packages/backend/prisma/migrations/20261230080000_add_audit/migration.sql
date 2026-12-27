-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('signIn', 'access', 'operate', 'deliver', 'connect', 'disconnect', 'delete', 'infer');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('succeeded', 'denied');

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "action" "AuditAction" NOT NULL,
    "outcome" "AuditOutcome" NOT NULL,
    "actorId" TEXT,
    "repositoryId" TEXT,
    "reviewId" TEXT,
    "requestId" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AuditEvent_occurredAt_idx" ON "AuditEvent"("occurredAt");

