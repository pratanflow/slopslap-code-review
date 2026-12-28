-- A migration that the version in ../rehearsal does not know.
ALTER TABLE "Review" ADD COLUMN "rehearsal" TEXT;
