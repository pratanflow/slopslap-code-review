-- AlterTable
ALTER TABLE "PullRequest" ADD COLUMN     "summaryDueAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "FindingDismissal" (
    "findingId" TEXT NOT NULL,
    "userId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FindingDismissal_pkey" PRIMARY KEY ("findingId")
);

-- CreateIndex
CREATE INDEX "PullRequest_summaryDueAt_idx" ON "PullRequest"("summaryDueAt");

-- AddForeignKey
ALTER TABLE "FindingDismissal" ADD CONSTRAINT "FindingDismissal_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FindingDismissal" ADD CONSTRAINT "FindingDismissal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
