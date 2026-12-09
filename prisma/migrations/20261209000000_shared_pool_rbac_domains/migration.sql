-- AlterTable: User (per-user daily API credit caps)
ALTER TABLE "User"
  ADD COLUMN "daily_api_limit" INTEGER NOT NULL DEFAULT 40,
  ADD COLUMN "api_calls_today" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "api_usage_reset_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "User" SET "daily_api_limit" = -1 WHERE "role" = 'admin';
UPDATE "User" SET "daily_api_limit" = 100 WHERE "role" = 'super_user';

-- AlterTable: SearchCampaign (industry domain)
ALTER TABLE "SearchCampaign"
  ADD COLUMN "industry_domain" TEXT NOT NULL DEFAULT 'IT & Software';

-- AlterTable: SearchRun (triggered_by_user_id + industry_domain)
ALTER TABLE "SearchRun"
  ADD COLUMN "triggered_by_user_id" UUID,
  ADD COLUMN "industry_domain" TEXT NOT NULL DEFAULT 'IT & Software';

ALTER TABLE "SearchRun"
  ADD CONSTRAINT "SearchRun_triggered_by_user_id_fkey"
  FOREIGN KEY ("triggered_by_user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: CompanyLead (industry_domain + audit user tracking)
ALTER TABLE "CompanyLead"
  ADD COLUMN "industry_domain" TEXT NOT NULL DEFAULT 'Other',
  ADD COLUMN "created_by_user_id" UUID,
  ADD COLUMN "updated_by_user_id" UUID;

CREATE INDEX "CompanyLead_industry_domain_idx" ON "CompanyLead"("industry_domain");

ALTER TABLE "CompanyLead"
  ADD CONSTRAINT "CompanyLead_created_by_user_id_fkey"
  FOREIGN KEY ("created_by_user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CompanyLead"
  ADD CONSTRAINT "CompanyLead_updated_by_user_id_fkey"
  FOREIGN KEY ("updated_by_user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: ActivityLog
CREATE TABLE "ActivityLog" (
  "id" UUID NOT NULL,
  "user_id" UUID,
  "company_lead_id" UUID,
  "action" TEXT NOT NULL,
  "details" TEXT NOT NULL,
  "metadata" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ActivityLog_user_id_created_at_idx" ON "ActivityLog"("user_id", "created_at");
CREATE INDEX "ActivityLog_company_lead_id_created_at_idx" ON "ActivityLog"("company_lead_id", "created_at");
CREATE INDEX "ActivityLog_created_at_idx" ON "ActivityLog"("created_at");

ALTER TABLE "ActivityLog"
  ADD CONSTRAINT "ActivityLog_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ActivityLog"
  ADD CONSTRAINT "ActivityLog_company_lead_id_fkey"
  FOREIGN KEY ("company_lead_id") REFERENCES "CompanyLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: SystemSetting
CREATE TABLE "SystemSetting" (
  "key" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "updated_by" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- Seed default active_ai_model from AppSettings if present
INSERT INTO "SystemSetting" ("key", "value", "updated_by", "updated_at")
SELECT 'active_ai_model', COALESCE("gemini_model", 'gemini-3.5-flash'), "updated_by", COALESCE("updated_at", CURRENT_TIMESTAMP)
FROM "AppSettings" WHERE "id" = 'global'
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "SystemSetting" ("key", "value", "updated_by", "updated_at")
VALUES ('active_ai_model', 'gemini-3.5-flash', 'system', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
