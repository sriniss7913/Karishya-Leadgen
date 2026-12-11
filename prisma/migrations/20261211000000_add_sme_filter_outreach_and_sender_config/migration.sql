-- AlterTable
ALTER TABLE "CompanyLead"
  ADD COLUMN IF NOT EXISTS "employee_count" INTEGER,
  ADD COLUMN IF NOT EXISTS "company_size_label" TEXT,
  ADD COLUMN IF NOT EXISTS "emails_sent_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "last_emailed_at" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "CompanyLead_employee_count_idx" ON "CompanyLead"("employee_count");

-- CreateTable
CREATE TABLE IF NOT EXISTS "OutreachLog" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "company_lead_id" UUID NOT NULL,
    "recipient_email" TEXT NOT NULL,
    "step_number" INTEGER NOT NULL DEFAULT 1,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "error_message" TEXT,
    "sent_by_user_id" UUID,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OutreachLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "OutreachLog_company_lead_id_step_number_idx" ON "OutreachLog"("company_lead_id", "step_number");
CREATE INDEX IF NOT EXISTS "OutreachLog_sent_at_idx" ON "OutreachLog"("sent_at");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'OutreachLog_company_lead_id_fkey'
  ) THEN
    ALTER TABLE "OutreachLog"
      ADD CONSTRAINT "OutreachLog_company_lead_id_fkey"
      FOREIGN KEY ("company_lead_id") REFERENCES "CompanyLead"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'OutreachLog_sent_by_user_id_fkey'
  ) THEN
    ALTER TABLE "OutreachLog"
      ADD CONSTRAINT "OutreachLog_sent_by_user_id_fkey"
      FOREIGN KEY ("sent_by_user_id") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "EmailSenderConfig" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "sender_name" TEXT NOT NULL DEFAULT 'Karishya Recruitment',
    "sender_email" TEXT NOT NULL DEFAULT '',
    "reply_to_email" TEXT,
    "smtp_host" TEXT NOT NULL DEFAULT '',
    "smtp_port" INTEGER NOT NULL DEFAULT 587,
    "smtp_user" TEXT NOT NULL DEFAULT '',
    "smtp_pass" TEXT NOT NULL DEFAULT '',
    "smtp_secure" BOOLEAN NOT NULL DEFAULT false,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailSenderConfig_pkey" PRIMARY KEY ("id")
);
