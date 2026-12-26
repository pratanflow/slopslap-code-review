-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('queued', 'running', 'completed');

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "finishedAt" TIMESTAMP(3),
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "status" "ReviewStatus" NOT NULL DEFAULT 'queued';
