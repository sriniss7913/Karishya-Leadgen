-- CreateEnum
CREATE TYPE "ApifyDeepScanStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED_OR_EMPTY');

-- AlterTable: CompanyLead
ALTER TABLE "CompanyLead"
  ADD COLUMN "apify_deep_scan_status" "ApifyDeepScanStatus" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "apify_deep_scan_error" TEXT;

-- AlterTable: DecisionMaker
ALTER TABLE "DecisionMaker"
  ADD COLUMN "phone_source" TEXT;

-- Backfill existing leads that already have a direct email or phone as SUCCEEDED
UPDATE "CompanyLead" cl
SET "apify_deep_scan_status" = 'SUCCEEDED'
WHERE EXISTS (
  SELECT 1
  FROM "DecisionMaker" dm
  WHERE dm."companyLeadId" = cl."id"
    AND (
      (dm."email" IS NOT NULL AND dm."email" <> '')
      OR (dm."phoneOrWhatsapp" IS NOT NULL AND dm."phoneOrWhatsapp" <> '')
    )
);
