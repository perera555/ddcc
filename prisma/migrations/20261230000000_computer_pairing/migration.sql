-- Phase 7 step 2: pairing. Each computer's public signing key and when it was paired.
ALTER TABLE "Computer" ADD COLUMN "publicKey" TEXT;
ALTER TABLE "Computer" ADD COLUMN "pairedAt" TIMESTAMP(3);
