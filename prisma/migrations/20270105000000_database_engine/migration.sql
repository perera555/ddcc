-- Setup assistant step 4b: project databases on MariaDB (MySQL projects) as well as PostgreSQL.
ALTER TABLE "ProjectDatabase" ADD COLUMN "engine" TEXT NOT NULL DEFAULT 'postgresql';
