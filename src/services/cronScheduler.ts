import cron, { type ScheduledTask } from "node-cron";
import { prisma } from "@/lib/prisma";
import { runDiscoveryAndEnrichmentPipeline } from "@/services/geminiLeadAgent";

const globalForCron = globalThis as unknown as {
  karishyaCronTask?: ScheduledTask;
  karishyaCronRunning?: boolean;
};

/**
 * Executes all active SearchCampaigns sequentially.
 */
export async function runActiveCampaignsJob(): Promise<void> {
  if (globalForCron.karishyaCronRunning) {
    console.log("[Cron] Previous discovery job still running, skipping cycle.");
    return;
  }

  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === "your-gemini-api-key-here") {
    console.log("[Cron] GEMINI_API_KEY not configured, skipping scheduled campaign run.");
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

    console.log(`[Cron] Running ${activeCampaigns.length} active search campaign(s)...`);

    for (const campaign of activeCampaigns) {
      try {
        const result = await runDiscoveryAndEnrichmentPipeline({
          targetRoles: campaign.targetRoles,
          locations: campaign.locations,
          portals: campaign.portals,
          excludeConsultancies: true,
        });

        await prisma.searchCampaign.update({
          where: { id: campaign.id },
          data: { lastRunAt: new Date() },
        });

        console.log(
          `[Cron] Campaign "${campaign.name}" complete: +${result.companiesUpserted} companies, ${result.companiesEnriched} enriched.`
        );
      } catch (err) {
        console.error(`[Cron] Campaign "${campaign.name}" failed:`, err);
      }
    }
  } finally {
    globalForCron.karishyaCronRunning = false;
  }
}

/**
 * Initializes daily background discovery schedule (09:00 AM IST / server time).
 */
export function startCronScheduler(): void {
  if (globalForCron.karishyaCronTask) {
    return;
  }

  // Run daily at 09:00 AM
  globalForCron.karishyaCronTask = cron.schedule("0 9 * * *", () => {
    void runActiveCampaignsJob();
  });

  console.log("[Cron] Daily SearchCampaign scheduler registered (0 9 * * *).");
}
