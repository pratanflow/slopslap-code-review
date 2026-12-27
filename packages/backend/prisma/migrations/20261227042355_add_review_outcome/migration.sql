-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "analyzedAt" TIMESTAMP(3),
ADD COLUMN     "outcome" "ReviewStatus";
