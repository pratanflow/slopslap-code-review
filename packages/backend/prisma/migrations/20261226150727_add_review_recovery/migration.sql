-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "recoversId" TEXT;

-- AlterTable
ALTER TABLE "ReviewedBundle" ADD COLUMN     "reused" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "Review" ADD CONSTRAINT "Review_recoversId_fkey" FOREIGN KEY ("recoversId") REFERENCES "Review"("id") ON DELETE SET NULL ON UPDATE CASCADE;
