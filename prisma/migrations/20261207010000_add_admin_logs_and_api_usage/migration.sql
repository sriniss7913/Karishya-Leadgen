-- CreateTable: AppLog
CREATE TABLE "AppLog" (
    "id" UUID NOT NULL,
    "level" TEXT NOT NULL DEFAULT 'INFO',
    "source" TEXT NOT NULL DEFAULT 'app',
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable: ApiUsageEvent
CREATE TABLE "ApiUsageEvent" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "model_or_actor" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUCCESS',
    "http_status" INTEGER,
    "tokens_sent" INTEGER NOT NULL DEFAULT 0,
    "tokens_received" INTEGER NOT NULL DEFAULT 0,
    "total_tokens" INTEGER NOT NULL DEFAULT 0,
    "cost_usd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "units_count" INTEGER NOT NULL DEFAULT 0,
    "duration_ms" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "search_run_id" UUID,
    "user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiUsageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppLog_created_at_idx" ON "AppLog"("created_at");
CREATE INDEX "AppLog_level_created_at_idx" ON "AppLog"("level", "created_at");
CREATE INDEX "AppLog_source_created_at_idx" ON "AppLog"("source", "created_at");

-- CreateIndex
CREATE INDEX "ApiUsageEvent_provider_created_at_idx" ON "ApiUsageEvent"("provider", "created_at");
CREATE INDEX "ApiUsageEvent_status_created_at_idx" ON "ApiUsageEvent"("status", "created_at");
CREATE INDEX "ApiUsageEvent_created_at_idx" ON "ApiUsageEvent"("created_at");
