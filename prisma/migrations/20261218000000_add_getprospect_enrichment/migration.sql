-- AlterTable: Add GetProspect API key to PipelineConfig and dedicated contact fields to CompanyLead
ALTER TABLE "PipelineConfig" ADD COLUMN IF NOT EXISTS "getProspectApiKey" TEXT;
ALTER TABLE "CompanyLead"
  ADD COLUMN IF NOT EXISTS "getProspectPhone" TEXT,
  ADD COLUMN IF NOT EXISTS "getProspectEmail" TEXT;
