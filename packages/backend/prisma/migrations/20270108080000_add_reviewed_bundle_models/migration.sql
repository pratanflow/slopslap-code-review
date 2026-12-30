-- AlterTable
ALTER TABLE "ReviewedBundle" ADD COLUMN     "checkModel" TEXT,
ADD COLUMN     "model" TEXT;

-- CreateIndex
CREATE INDEX "ReviewedBundle_contextHash_idx" ON "ReviewedBundle"("contextHash");
