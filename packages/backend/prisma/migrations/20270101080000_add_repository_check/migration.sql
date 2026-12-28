-- AlterTable
ALTER TABLE "PullRequest" ADD COLUMN     "baselineSha" TEXT;

-- CreateTable
CREATE TABLE "RepositoryCheck" (
    "repositoryId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "hasBaseline" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "RepositoryCheck_pkey" PRIMARY KEY ("repositoryId")
);

-- CreateIndex
CREATE INDEX "RepositoryCheck_dueAt_idx" ON "RepositoryCheck"("dueAt");

-- AddForeignKey
ALTER TABLE "RepositoryCheck" ADD CONSTRAINT "RepositoryCheck_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "Repository"("id") ON DELETE CASCADE ON UPDATE CASCADE;

