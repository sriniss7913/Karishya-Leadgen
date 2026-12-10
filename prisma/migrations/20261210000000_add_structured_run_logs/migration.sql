-- AlterTable
ALTER TABLE "SearchRun" ADD COLUMN IF NOT EXISTS "run_logs" JSONB DEFAULT '[]'::jsonb;
