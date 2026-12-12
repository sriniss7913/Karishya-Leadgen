-- AlterTable: Add non-destructive secondary email/phone verification fields to CompanyLead
ALTER TABLE "CompanyLead"
ADD COLUMN IF NOT EXISTS "secondary_email" TEXT,
ADD COLUMN IF NOT EXISTS "secondary_email_source" TEXT,
ADD COLUMN IF NOT EXISTS "secondary_phone" TEXT,
ADD COLUMN IF NOT EXISTS "secondary_phone_source" TEXT,
ADD COLUMN IF NOT EXISTS "signal_hire_request_id" TEXT;

-- AlterTable: Add secondary email/phone verification fields to DecisionMaker
ALTER TABLE "DecisionMaker"
ADD COLUMN IF NOT EXISTS "secondary_email" TEXT,
ADD COLUMN IF NOT EXISTS "secondary_phone" TEXT,
ADD COLUMN IF NOT EXISTS "verification_source" TEXT;

-- AlterTable: Add ContactOut & SignalHire API key fields to PipelineConfig
ALTER TABLE "PipelineConfig"
ADD COLUMN IF NOT EXISTS "contact_out_api_key" TEXT NOT NULL DEFAULT '',
ADD COLUMN IF NOT EXISTS "signal_hire_api_key" TEXT NOT NULL DEFAULT '';

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CompanyLead_signal_hire_request_id_idx" ON "CompanyLead"("signal_hire_request_id");
