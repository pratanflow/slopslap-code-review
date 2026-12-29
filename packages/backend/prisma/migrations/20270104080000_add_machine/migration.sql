-- CreateEnum
CREATE TYPE "MachineTaskKind" AS ENUM ('domain', 'backup', 'restart', 'logs');

-- CreateEnum
CREATE TYPE "MachineTaskStep" AS ENUM ('prepare', 'ports', 'certificate', 'start', 'backup', 'logs', 'busy', 'terminal', 'interrupted');

-- AlterTable
ALTER TABLE "Installation" ADD COLUMN     "backupHour" INTEGER;

-- CreateTable
CREATE TABLE "Operator" (
    "githubId" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Operator_pkey" PRIMARY KEY ("githubId")
);

-- CreateTable
CREATE TABLE "Machine" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "seenAt" TIMESTAMP(3) NOT NULL,
    "diskFreeBytes" BIGINT NOT NULL,
    "backups" JSONB NOT NULL,
    "backupTriedAt" TIMESTAMP(3),
    "logs" JSONB,

    CONSTRAINT "Machine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MachineTask" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "kind" "MachineTaskKind" NOT NULL,
    "domain" TEXT,
    "requestedAt" TIMESTAMP(3),
    "status" "UpdateStatus" NOT NULL,
    "step" "MachineTaskStep",
    "detail" TEXT,

    CONSTRAINT "MachineTask_pkey" PRIMARY KEY ("id")
);

