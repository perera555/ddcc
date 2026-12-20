-- Website protection modes (Phase 12 step 9). Existing websites start in MONITOR (today's behaviour).

-- CreateEnum
CREATE TYPE "ProtectionMode" AS ENUM ('MONITOR', 'PROTECTION', 'REPAIR');

-- AlterTable
ALTER TABLE "Website" ADD COLUMN "mode" "ProtectionMode" NOT NULL DEFAULT 'MONITOR';
