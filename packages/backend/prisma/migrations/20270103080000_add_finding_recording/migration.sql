-- AlterEnum
ALTER TYPE "InferenceStage" ADD VALUE 'recording';

-- AlterEnum
ALTER TYPE "TraceOperation" ADD VALUE 'recording';

-- CreateTable
CREATE TABLE "FindingRecording" (
    "findingId" TEXT NOT NULL,
    "isReproduced" BOOLEAN NOT NULL,
    "checks" JSONB NOT NULL,
    "script" TEXT NOT NULL,
    "stubs" JSONB NOT NULL,
    "image" BYTEA NOT NULL,
    "video" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FindingRecording_pkey" PRIMARY KEY ("findingId")
);

-- AddForeignKey
ALTER TABLE "FindingRecording" ADD CONSTRAINT "FindingRecording_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "Finding"("id") ON DELETE CASCADE ON UPDATE CASCADE;
