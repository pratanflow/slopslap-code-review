-- AlterTable
ALTER TABLE "PullRequest" ADD COLUMN     "summaryCommentId" TEXT;

-- AlterTable
ALTER TABLE "Review" ADD COLUMN     "publishedAt" TIMESTAMP(3);
