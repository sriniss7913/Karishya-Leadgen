-- CreateTable
CREATE TABLE IF NOT EXISTS "PipelineConfig" (
    "id" TEXT NOT NULL DEFAULT 'global',
    "target_leads_per_run" INTEGER NOT NULL DEFAULT 40,
    "target_leads_per_portal" INTEGER NOT NULL DEFAULT 10,
    "per_actor_raw_limit" JSONB NOT NULL DEFAULT '{"linkedin":30,"naukri":30,"indeed":30,"shine":30,"linkedinProfileEnricher":10}'::jsonb,
    "updated_by" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PipelineConfig_pkey" PRIMARY KEY ("id")
);
