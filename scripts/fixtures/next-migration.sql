-- A migration that the installed version does not know. scripts/installer-test.sh updates to it.
ALTER TABLE "Review" ADD COLUMN "rehearsal" TEXT;
