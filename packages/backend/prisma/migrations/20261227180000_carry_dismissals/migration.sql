-- AlterEnum
ALTER TYPE "InferenceStage" ADD VALUE 'comparison';

-- AlterTable
ALTER TABLE "ReviewedBundle" ADD COLUMN     "contextHash" TEXT;

-- AlterTable: until now, every dismissal was made by a person on that finding.
ALTER TABLE "FindingDismissal" ADD COLUMN     "originId" TEXT;
UPDATE "FindingDismissal" SET "originId" = "findingId";
ALTER TABLE "FindingDismissal" ALTER COLUMN "originId" SET NOT NULL;

-- CreateIndex
CREATE INDEX "FindingDismissal_originId_idx" ON "FindingDismissal"("originId");
