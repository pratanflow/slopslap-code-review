-- CreateEnum
CREATE TYPE "AiToolSetupFailure" AS ENUM ('install', 'signIn');

-- AlterTable
ALTER TABLE "AiTool" ADD COLUMN     "models" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "AiToolSetup" (
    "id" TEXT NOT NULL,
    "tool" "ReviewAi" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "signInUrl" TEXT,
    "finishedAt" TIMESTAMP(3),
    "failure" "AiToolSetupFailure",

    CONSTRAINT "AiToolSetup_pkey" PRIMARY KEY ("id")
);
