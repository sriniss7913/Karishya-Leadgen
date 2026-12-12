-- AlterTable: Add search-time company size tiers to SearchRun
ALTER TABLE "SearchRun"
ADD COLUMN IF NOT EXISTS "company_size_tiers" TEXT[] DEFAULT ARRAY['MICRO', 'SMALL', 'MEDIUM', 'MID_LARGE']::TEXT[];

-- AlterTable: Add Google Maps & HarvestAPI fallback controls to PipelineConfig
ALTER TABLE "PipelineConfig"
ADD COLUMN IF NOT EXISTS "enable_google_maps_phone_fallback" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "google_maps_max_lookups_per_run" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN IF NOT EXISTS "enable_harvest_decision_maker_fallback" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN IF NOT EXISTS "harvest_max_companies_per_run" INTEGER NOT NULL DEFAULT 10;
