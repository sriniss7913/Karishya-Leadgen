-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED_TO_CLIENT', 'REJECTED');

-- CreateTable
CREATE TABLE "SearchCampaign" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "targetRoles" TEXT[],
    "locations" TEXT[],
    "portals" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchCampaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyLead" (
    "id" UUID NOT NULL,
    "companyName" TEXT NOT NULL,
    "normalizedName" TEXT NOT NULL,
    "website" TEXT,
    "industry" TEXT,
    "companySize" TEXT,
    "isConsultancy" BOOLEAN NOT NULL DEFAULT false,
    "isBlacklisted" BOOLEAN NOT NULL DEFAULT false,
    "leadScore" INTEGER NOT NULL DEFAULT 30,
    "status" "LeadStatus" NOT NULL DEFAULT 'NEW',
    "outreachPitch" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JobSignal" (
    "id" UUID NOT NULL,
    "companyLeadId" UUID NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "portalSource" TEXT NOT NULL,
    "jobUrl" TEXT NOT NULL,
    "urgencySignals" TEXT NOT NULL DEFAULT '',
    "postedTimeframe" TEXT,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JobSignal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionMaker" (
    "id" UUID NOT NULL,
    "companyLeadId" UUID NOT NULL,
    "fullName" TEXT NOT NULL,
    "designation" TEXT NOT NULL,
    "email" TEXT,
    "phoneOrWhatsapp" TEXT,
    "linkedinProfileUrl" TEXT,
    "confidenceNote" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionMaker_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchCampaign_isActive_idx" ON "SearchCampaign"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyLead_normalizedName_key" ON "CompanyLead"("normalizedName");

-- CreateIndex
CREATE INDEX "CompanyLead_status_isBlacklisted_idx" ON "CompanyLead"("status", "isBlacklisted");

-- CreateIndex
CREATE INDEX "CompanyLead_leadScore_idx" ON "CompanyLead"("leadScore");

-- CreateIndex
CREATE UNIQUE INDEX "JobSignal_jobUrl_key" ON "JobSignal"("jobUrl");

-- CreateIndex
CREATE INDEX "JobSignal_companyLeadId_idx" ON "JobSignal"("companyLeadId");

-- CreateIndex
CREATE INDEX "JobSignal_portalSource_idx" ON "JobSignal"("portalSource");

-- CreateIndex
CREATE INDEX "DecisionMaker_companyLeadId_idx" ON "DecisionMaker"("companyLeadId");

-- AddForeignKey
ALTER TABLE "JobSignal" ADD CONSTRAINT "JobSignal_companyLeadId_fkey" FOREIGN KEY ("companyLeadId") REFERENCES "CompanyLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionMaker" ADD CONSTRAINT "DecisionMaker_companyLeadId_fkey" FOREIGN KEY ("companyLeadId") REFERENCES "CompanyLead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

