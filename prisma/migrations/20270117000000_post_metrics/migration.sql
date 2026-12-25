-- Phase 18 step 5: results of published posts, as the platforms report them.
ALTER TABLE "SocialPostTarget" ADD COLUMN "metrics" JSONB;
ALTER TABLE "SocialPostTarget" ADD COLUMN "metricsAt" TIMESTAMP(3);
ALTER TABLE "SocialPostTarget" ADD COLUMN "metricsError" TEXT;
