-- Phase 7 step 1: each DDCC connection names its computer (SET by the client: -c ddcc.computer_id=<id>).
-- Audit entries and sessions take it automatically; rows written without it stay NULL.
ALTER TABLE "AuditLog" ALTER COLUMN "computerId" SET DEFAULT NULLIF(current_setting('ddcc.computer_id', true), '');
ALTER TABLE "Session" ALTER COLUMN "computerId" SET DEFAULT NULLIF(current_setting('ddcc.computer_id', true), '');
