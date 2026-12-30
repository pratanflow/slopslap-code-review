-- AlterEnum
ALTER TYPE "InferenceStage" ADD VALUE 'deduplication';

-- AlterEnum
ALTER TYPE "TraceOperation" ADD VALUE 'deduplication' BEFORE 'comparison';

-- AlterTable
ALTER TABLE "Finding" ADD COLUMN "duplicateOfId" TEXT;

-- CreateIndex
CREATE INDEX "Finding_duplicateOfId_idx" ON "Finding"("duplicateOfId");

-- AddForeignKey
ALTER TABLE "Finding" ADD CONSTRAINT "Finding_duplicateOfId_fkey" FOREIGN KEY ("duplicateOfId") REFERENCES "Finding"("id") ON DELETE SET NULL ON UPDATE CASCADE;
