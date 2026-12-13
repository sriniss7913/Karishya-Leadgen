-- AlterTable: Add Hunter.io API key field to PipelineConfig
ALTER TABLE "PipelineConfig"
ADD COLUMN IF NOT EXISTS "hunter_api_key" TEXT NOT NULL DEFAULT '';
