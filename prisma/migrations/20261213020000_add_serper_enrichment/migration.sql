-- AlterTable: Add Serper.dev API key to PipelineConfig and dedicated POC fields to CompanyLead
ALTER TABLE "PipelineConfig" ADD COLUMN IF NOT EXISTS "serperApiKey" TEXT;
ALTER TABLE "CompanyLead"
  ADD COLUMN IF NOT EXISTS "serperPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "serperEmail" TEXT;
