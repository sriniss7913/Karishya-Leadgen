-- AlterTable: Add dedicated Hunter.io email & phone fields to CompanyLead for side-by-side validation
ALTER TABLE "CompanyLead"
  ADD COLUMN IF NOT EXISTS "hunterEmail" TEXT,
  ADD COLUMN IF NOT EXISTS "hunterPhone" TEXT;
