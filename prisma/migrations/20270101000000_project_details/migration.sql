-- Phase 4 step 3: who approved an app's scripts, and exactly what was approved.
-- An approval is valid only while the commands and script texts are unchanged.
ALTER TABLE "AppUnit" ADD COLUMN "commandsApprovedAt" TIMESTAMP(3);
ALTER TABLE "AppUnit" ADD COLUMN "commandsApprovedById" TEXT;
ALTER TABLE "AppUnit" ADD COLUMN "approvedCommands" JSONB;
