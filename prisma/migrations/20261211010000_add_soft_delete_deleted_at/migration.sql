-- AlterTable: Add non-destructive soft-delete columns
ALTER TABLE "CompanyLead" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "JobSignal" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);
ALTER TABLE "DecisionMaker" ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "CompanyLead_deleted_at_idx" ON "CompanyLead"("deleted_at");
