-- Project import: keep the last analysis with the project. Only adds columns: existing data is untouched.
ALTER TABLE "Project" ADD COLUMN "analysis" JSONB;
ALTER TABLE "Project" ADD COLUMN "lastAnalyzedAt" TIMESTAMP(3);
