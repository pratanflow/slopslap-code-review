-- CreateEnum
CREATE TYPE "InferenceFailure" AS ENUM ('unroutable', 'unusable', 'rejected');

-- AlterEnum
ALTER TYPE "ReviewStatus" ADD VALUE 'partial';

-- AlterTable
ALTER TABLE "Finding" ADD COLUMN     "failure" "InferenceFailure";

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "filesReviewed" INTEGER,
ADD COLUMN     "filesTotal" INTEGER,
ADD COLUMN     "gaps" JSONB;

-- AlterTable
ALTER TABLE "ReviewedBundle" ADD COLUMN     "failure" "InferenceFailure";
