-- CreateEnum
CREATE TYPE "ReviewAi" AS ENUM ('openrouter', 'claudeCode', 'codex');

-- CreateEnum
CREATE TYPE "AiCheckFailure" AS ENUM ('unavailable', 'rejected', 'unroutable', 'unusable');

-- AlterEnum
ALTER TYPE "AuditAction" ADD VALUE 'configure';

-- CreateTable
CREATE TABLE "Installation" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "githubAppId" TEXT,
    "githubAppSlug" TEXT,
    "githubClientId" TEXT,
    "githubClientSecret" TEXT,
    "githubPrivateKey" TEXT,
    "githubWebhookSecret" TEXT,
    "operatorGithubId" TEXT,
    "reviewAi" "ReviewAi",
    "reviewModel" TEXT,
    "openRouterApiKey" TEXT,
    "scanRequestedAt" TIMESTAMP(3),
    "scannedAt" TIMESTAMP(3),

    CONSTRAINT "Installation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTool" (
    "name" "ReviewAi" NOT NULL,
    "version" TEXT,
    "isSignedIn" BOOLEAN NOT NULL,

    CONSTRAINT "AiTool_pkey" PRIMARY KEY ("name")
);

-- CreateTable
CREATE TABLE "AiCheck" (
    "id" TEXT NOT NULL,
    "reviewAi" "ReviewAi" NOT NULL,
    "reviewModel" TEXT NOT NULL,
    "openRouterApiKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "failure" "AiCheckFailure",

    CONSTRAINT "AiCheck_pkey" PRIMARY KEY ("id")
);

