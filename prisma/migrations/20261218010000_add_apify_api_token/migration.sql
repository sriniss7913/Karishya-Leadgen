-- AlterTable: Add Apify API token to PipelineConfig
ALTER TABLE "PipelineConfig" ADD COLUMN IF NOT EXISTS "apifyApiToken" TEXT;
