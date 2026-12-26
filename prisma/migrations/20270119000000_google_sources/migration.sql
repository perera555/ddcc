-- Phase 18 step 6b: Google Analytics 4 and Search Console visitor sources use a connected Google account.
ALTER TABLE "TrafficSource" ADD COLUMN "googleAccountId" TEXT;
