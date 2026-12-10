-- AlterEnum
ALTER TYPE "SearchRunStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

-- AlterTable
ALTER TABLE "SearchRun" ADD COLUMN IF NOT EXISTS "current_stage" TEXT NOT NULL DEFAULT 'Initializing search...';
