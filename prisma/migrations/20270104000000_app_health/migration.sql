-- Phase 6 step 3: health check address and restart-after-crash per app.
ALTER TABLE "AppUnit" ADD COLUMN "healthPath" TEXT;
ALTER TABLE "AppUnit" ADD COLUMN "restartOnCrash" BOOLEAN NOT NULL DEFAULT false;
