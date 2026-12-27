-- CreateEnum
CREATE TYPE "RatingVerdict" AS ENUM ('correct', 'incorrect', 'unsure');

-- CreateEnum
CREATE TYPE "RatingFlag" AS ENUM ('duplicate', 'wrongSeverity', 'unnecessary');

-- CreateTable
CREATE TABLE "FindingRating" (
    "findingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "verdict" "RatingVerdict",
    "flags" "RatingFlag"[],
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FindingRating_pkey" PRIMARY KEY ("findingId","userId")
);

-- AddForeignKey
ALTER TABLE "FindingRating" ADD CONSTRAINT "FindingRating_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingRating" ADD CONSTRAINT "FindingRating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

