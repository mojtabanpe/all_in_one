-- AlterTable (additive for blue/green rollout; keep refreshIntervalHours intact)
ALTER TABLE "noche_watches" ADD COLUMN "refreshIntervalMinutes" INTEGER NOT NULL DEFAULT 240;

-- Backfill existing watches from their legacy hourly cadence (minimum 5 minutes)
UPDATE "noche_watches" SET "refreshIntervalMinutes" = GREATEST(5, "refreshIntervalHours" * 60);
