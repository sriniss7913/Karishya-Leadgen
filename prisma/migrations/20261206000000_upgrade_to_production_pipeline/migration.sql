-- CreateEnum
CREATE TYPE "DateFilterType" AS ENUM ('PAST_24H', 'PAST_3D', 'PAST_7D', 'PAST_14D', 'PAST_30D', 'CUSTOM_RANGE');

-- CreateEnum
CREATE TYPE "SearchRunStatus" AS ENUM ('QUEUED', 'SCRAPING_PORTALS', 'AI_FILTERING', 'ENRICHING_CONTACTS', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PhoneRevealStatus" AS ENUM ('NOT_REQUESTED', 'PENDING_WEBHOOK', 'REVEALED', 'UNAVAILABLE');

-- AlterTable: SearchCampaign
ALTER TABLE "SearchCampaign" ADD COLUMN "dateFilterType" "DateFilterType" NOT NULL DEFAULT 'PAST_7D';

-- AlterTable: CompanyLead
ALTER TABLE "CompanyLead" ADD COLUMN "domain" TEXT;
ALTER TABLE "CompanyLead" ADD COLUMN "linkedinUrl" TEXT;
ALTER TABLE "CompanyLead" ADD COLUMN "lastEnrichedAt" TIMESTAMP(3);

-- AlterTable: JobSignal
ALTER TABLE "JobSignal" ADD COLUMN "postedAt" TIMESTAMP(3);
ALTER TABLE "JobSignal" ADD COLUMN "salaryText" TEXT;
ALTER TABLE "JobSignal" ADD COLUMN "jobPosterName" TEXT;
ALTER TABLE "JobSignal" ADD COLUMN "jobPosterProfileUrl" TEXT;

-- AlterTable: DecisionMaker
ALTER TABLE "DecisionMaker" ADD COLUMN "emailStatus" TEXT;
ALTER TABLE "DecisionMaker" ADD COLUMN "phoneRevealStatus" "PhoneRevealStatus" NOT NULL DEFAULT 'NOT_REQUESTED';
ALTER TABLE "DecisionMaker" ADD COLUMN "apolloPersonId" TEXT;

-- CreateTable: SearchRun
CREATE TABLE "SearchRun" (
    "id" UUID NOT NULL,
    "campaignId" UUID,
    "targetRoles" TEXT[],
    "locations" TEXT[],
    "portals" TEXT[],
    "excludeConsultancies" BOOLEAN NOT NULL DEFAULT true,
    "jobsPerPortal" INTEGER NOT NULL DEFAULT 25,
    "queryHash" TEXT NOT NULL,
    "dateFilterType" "DateFilterType" NOT NULL DEFAULT 'PAST_7D',
    "customStartDate" TIMESTAMP(3),
    "customEndDate" TIMESTAMP(3),
    "maxChargeUsd" DOUBLE PRECISION NOT NULL DEFAULT 0.25,
    "status" "SearchRunStatus" NOT NULL DEFAULT 'QUEUED',
    "progressPercent" INTEGER NOT NULL DEFAULT 0,
    "statusMessage" TEXT NOT NULL DEFAULT 'Queued for discovery...',
    "jobsFound" INTEGER NOT NULL DEFAULT 0,
    "consultanciesFiltered" INTEGER NOT NULL DEFAULT 0,
    "companiesUpserted" INTEGER NOT NULL DEFAULT 0,
    "companiesEnriched" INTEGER NOT NULL DEFAULT 0,
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "SearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchRun_queryHash_idx" ON "SearchRun"("queryHash");
CREATE INDEX "SearchRun_status_idx" ON "SearchRun"("status");
CREATE INDEX "SearchRun_createdAt_idx" ON "SearchRun"("createdAt");
CREATE INDEX "JobSignal_postedAt_idx" ON "JobSignal"("postedAt");
CREATE UNIQUE INDEX "DecisionMaker_apolloPersonId_key" ON "DecisionMaker"("apolloPersonId");

-- AddForeignKey
ALTER TABLE "SearchRun" ADD CONSTRAINT "SearchRun_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "SearchCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
