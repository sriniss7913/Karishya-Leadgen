import cron, { type ScheduledTask } from "node-cron";
import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeQueryHash } from "@/lib/dateFilter";
import { enqueueSearchRun } from "@/lib/queue";
import { getConfiguredGeminiModel } from "@/lib/settings";

const globalForCron = globalThis as unknown as {
  karishyaCronTask?: ScheduledTask;
  karishyaCronRunning?: boolean;
};

/**
 * Enqueues all active SearchCampaigns onto the BullMQ discovery pipeline.
 */
export async function runActiveCampaignsJob(): Promise<void> {
  if (globalForCron.karishyaCronRunning) {
    console.log("[Cron] Previous discovery cycle still running, skipping.");
    return;
  }

  globalForCron.karishyaCronRunning = true;
  try {
    const activeCampaigns = await prisma.searchCampaign.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "asc" },
    });

    if (activeCampaigns.length === 0) {
      return;
    }

    console.log(`[Cron] Enqueuing ${activeCampaigns.length} active search campaign(s)...`);

    for (const campaign of activeCampaigns) {
      try {
        const portalCount = Math.max(1, campaign.portals.length);
        const jobsPerPortal = Math.max(1, Math.ceil(100 / portalCount));

        const queryHash = computeQueryHash({
          industryDomain: campaign.industryDomain,
          targetRoles: campaign.targetRoles,
          locations: campaign.locations,
          portals: campaign.portals,
          excludeConsultancies: true,
          dateFilterType: campaign.dateFilterType,
          jobsPerPortal,
        });

        const run = await prisma.searchRun.create({
          data: {
            campaignId: campaign.id,
            industryDomain: campaign.industryDomain,
            targetRoles: campaign.targetRoles,
            locations: campaign.locations,
            portals: campaign.portals,
            excludeConsultancies: true,
            jobsPerPortal,
            queryHash,
            dateFilterType: campaign.dateFilterType,
            maxChargeUsd: 1.0,
            status: SearchRunStatus.QUEUED,
            progressPercent: 5,
            statusMessage: `Scheduled run for "${campaign.name}" (${campaign.industryDomain})`,
          },
        });

        const configuredModel = await getConfiguredGeminiModel();
        await enqueueSearchRun(run.id, configuredModel);
        console.log(`[Cron] Enqueued SearchRun ${run.id} for "${campaign.name}".`);
      } catch (err) {
        console.error(`[Cron] Failed to enqueue "${campaign.name}":`, err);
      }
    }
  } finally {
    globalForCron.karishyaCronRunning = false;
  }
}

/**
 * Initializes daily background discovery schedule (09:00 AM server time).
 */
export function startCronScheduler(): void {
  if (globalForCron.karishyaCronTask) {
    return;
  }

  globalForCron.karishyaCronTask = cron.schedule("0 9 * * *", () => {
    void runActiveCampaignsJob();
  });

  console.log("[Cron] Daily SearchCampaign scheduler registered (0 9 * * *).");
}
