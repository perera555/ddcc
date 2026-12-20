-- Phase 7 steps 3–5: sync between computers.
-- Every change to a synced table gets a number from one sequence (a trigger sets "syncVersion"), so a
-- computer can ask "everything after number N" without trusting clocks. Deletions leave a tombstone.
CREATE SEQUENCE IF NOT EXISTS ddcc_sync_seq;

ALTER TABLE "Payment" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "UserDevice" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "User" ADD COLUMN "syncVersion" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Plan" ADD COLUMN "syncVersion" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Payment" ADD COLUMN "syncVersion" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "UserDevice" ADD COLUMN "syncVersion" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Website" ADD COLUMN "syncVersion" BIGINT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION ddcc_sync_bump() RETURNS trigger AS $$
BEGIN
  NEW."syncVersion" := nextval('ddcc_sync_seq');
  RETURN NEW;
END $$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION ddcc_sync_tombstone() RETURNS trigger AS $$
BEGIN
  INSERT INTO "SyncTombstone" ("table", "recordId") VALUES (TG_TABLE_NAME, OLD."id");
  RETURN OLD;
END $$ LANGUAGE plpgsql;

-- A permission change is part of its user: it marks the user as changed (not while applying a sync).
CREATE OR REPLACE FUNCTION ddcc_sync_permission() RETURNS trigger AS $$
DECLARE uid TEXT;
BEGIN
  IF current_setting('ddcc.applying_sync', true) = 'on' THEN RETURN NULL; END IF;
  IF TG_OP = 'DELETE' THEN uid := OLD."userId"; ELSE uid := NEW."userId"; END IF;
  UPDATE "User" SET "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = uid;
  RETURN NULL;
END $$ LANGUAGE plpgsql;

CREATE TABLE "SyncTombstone" (
  "seq" BIGINT NOT NULL DEFAULT nextval('ddcc_sync_seq'),
  "table" TEXT NOT NULL,
  "recordId" TEXT NOT NULL,
  "deletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SyncTombstone_pkey" PRIMARY KEY ("seq")
);

CREATE TRIGGER ddcc_sync_bump BEFORE INSERT OR UPDATE ON "User" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_bump();
CREATE TRIGGER ddcc_sync_bump BEFORE INSERT OR UPDATE ON "Plan" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_bump();
CREATE TRIGGER ddcc_sync_bump BEFORE INSERT OR UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_bump();
CREATE TRIGGER ddcc_sync_bump BEFORE INSERT OR UPDATE ON "UserDevice" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_bump();
CREATE TRIGGER ddcc_sync_bump BEFORE INSERT OR UPDATE ON "Website" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_bump();
CREATE TRIGGER ddcc_sync_tombstone AFTER DELETE ON "User" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_tombstone();
CREATE TRIGGER ddcc_sync_tombstone AFTER DELETE ON "Plan" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_tombstone();
CREATE TRIGGER ddcc_sync_tombstone AFTER DELETE ON "Payment" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_tombstone();
CREATE TRIGGER ddcc_sync_tombstone AFTER DELETE ON "UserDevice" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_tombstone();
CREATE TRIGGER ddcc_sync_tombstone AFTER DELETE ON "Website" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_tombstone();
CREATE TRIGGER ddcc_sync_permission AFTER INSERT OR UPDATE OR DELETE ON "UserPermission" FOR EACH ROW EXECUTE FUNCTION ddcc_sync_permission();

-- Number the records that already exist.
UPDATE "Plan" SET "syncVersion" = 0;
UPDATE "User" SET "syncVersion" = 0;
UPDATE "UserDevice" SET "syncVersion" = 0;
UPDATE "Payment" SET "syncVersion" = 0;
UPDATE "Website" SET "syncVersion" = 0;

ALTER TABLE "Computer" ADD COLUMN "syncPullCursor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Computer" ADD COLUMN "syncPushCursor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Computer" ADD COLUMN "syncServedCursor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "Computer" ADD COLUMN "lastSyncAt" TIMESTAMP(3);
ALTER TABLE "Computer" ADD COLUMN "lastSyncError" TEXT;

CREATE TABLE "SyncConflict" (
  "id" TEXT NOT NULL,
  "table" TEXT NOT NULL,
  "recordId" TEXT NOT NULL,
  "peerId" TEXT NOT NULL,
  "peerName" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "kept" JSONB,
  "other" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "resolution" TEXT,
  CONSTRAINT "SyncConflict_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SyncConflict_resolvedAt_idx" ON "SyncConflict"("resolvedAt");

CREATE TABLE "SyncRun" (
  "id" TEXT NOT NULL,
  "peerId" TEXT NOT NULL,
  "peerName" TEXT NOT NULL,
  "side" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" TIMESTAMP(3),
  "ok" BOOLEAN NOT NULL DEFAULT false,
  "sent" INTEGER NOT NULL DEFAULT 0,
  "received" INTEGER NOT NULL DEFAULT 0,
  "conflicts" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT,
  CONSTRAINT "SyncRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SyncRun_startedAt_idx" ON "SyncRun"("startedAt");
