-- CreateEnum
CREATE TYPE "UpdateStatus" AS ENUM ('running', 'finished', 'failed');

-- CreateEnum
CREATE TYPE "UpdateStep" AS ENUM ('download', 'build', 'backup', 'migrate', 'start', 'terminal', 'interrupted');

-- CreateTable
CREATE TABLE "SoftwareUpdate" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "version" TEXT NOT NULL,
    "releaseTag" TEXT,
    "releaseName" TEXT,
    "releaseNotes" TEXT,
    "requestedAt" TIMESTAMP(3),
    "status" "UpdateStatus",
    "step" "UpdateStep",

    CONSTRAINT "SoftwareUpdate_pkey" PRIMARY KEY ("id")
);
