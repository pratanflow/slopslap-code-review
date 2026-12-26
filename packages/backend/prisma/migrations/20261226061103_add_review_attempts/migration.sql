-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ReviewStatus" ADD VALUE 'failed';
ALTER TYPE "ReviewStatus" ADD VALUE 'cancelled';

-- DropIndex
DROP INDEX "OutboxEntry_dispatchedAt_createdAt_idx";

-- AlterTable
ALTER TABLE "OutboxEntry" ADD COLUMN     "dispatchAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "leaseExpiresAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "OutboxEntry_dispatchedAt_dispatchAt_idx" ON "OutboxEntry"("dispatchedAt", "dispatchAt");

-- CreateIndex
CREATE INDEX "Review_status_leaseExpiresAt_idx" ON "Review"("status", "leaseExpiresAt");
