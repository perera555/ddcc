-- Owner rules enforced by the database itself (not only by application code).

-- 1. There can only ever be one OWNER account.
CREATE UNIQUE INDEX "User_single_owner" ON "User" ("role") WHERE "role" = 'OWNER';

-- 2. The OWNER is the internal administrator: never on a plan, never expires.
ALTER TABLE "User" ADD CONSTRAINT "User_owner_never_billed"
  CHECK ("role" <> 'OWNER' OR ("planId" IS NULL AND "accessExpiresAt" IS NULL));
