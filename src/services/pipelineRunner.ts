import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { extractJobsViaApify } from "@/services/apifyService";
import { qualifyAndPersistJobs } from "@/services/geminiQualifier";
import {
  runTier1ContactDiscovery,
  runTier2ApifyProfileEnrichment,
} from "@/services/contactEnrichment";

/**
 * Executes a SearchRun end-to-end (Apollo NEVER runs automatically):
 * 1. Multi-portal Apify job scrape & Gemini qualification (10% -> 45%)
 * 2. Tier 1 free contact discovery: poster capture, website crawl, Google Search LinkedIn, MX/SMTP (45% -> 65%)
 * 3. Tier 2 automatic paid Apify Profile Enricher on leads still missing direct contact (65% -> 90%)
 * 4. Complete (100%)
 */
export async function executeSearchRun(
  searchRunId: string,
  model?: string
): Promise<void> {
  const run = await prisma.searchRun.findUnique({
    where: { id: searchRunId },
  });

  if (!run) {
    throw new Error(`SearchRun not found: ${searchRunId}`);
  }

  const allWarnings: string[] = [];

  try {
    // Stage 1A: Multi-Portal Job Scrape via Apify (10% -> 30%)
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.SCRAPING_PORTALS,
        progressPercent: 10,
        statusMessage: `Extracting ${run.portals.join(", ")} job postings via Apify (${run.dateFilterType.replace(/_/g, " ")})...`,
      },
    });

    const apifyResult = await extractJobsViaApify({
      industryDomain: run.industryDomain,
      targetRoles: run.targetRoles,
      locations: run.locations,
      portals: run.portals,
      dateFilterType: run.dateFilterType,
      customStartDate: run.customStartDate,
      customEndDate: run.customEndDate,
      jobsPerPortal: run.jobsPerPortal,
      maxChargeUsd: run.maxChargeUsd,
      searchRunId: run.id,
    });

    allWarnings.push(...apifyResult.warnings);

    // Stage 1B: AI Filtering & Qualification via Gemini (30% -> 45%)
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.AI_FILTERING,
        progressPercent: 30,
        jobsFound: apifyResult.jobs.length,
        statusMessage:
          apifyResult.jobs.length > 0
            ? `Found ${apifyResult.jobs.length} date-matched posting(s) (filtered ${apifyResult.filteredOutByDate} outside timeframe). Deduplicating & classifying domain...`
            : "No new postings returned from Apify; finalizing run...",
      },
    });

    const qualified = await qualifyAndPersistJobs({
      jobs: apifyResult.jobs,
      excludeConsultancies: run.excludeConsultancies,
      industryDomain: run.industryDomain,
      model,
      searchRunId: run.id,
      triggeredByUserId: run.triggeredByUserId,
    });

    allWarnings.push(...qualified.warnings);

    const touchedLeadIds = qualified.touchedLeadIds;
    const totalLeads = touchedLeadIds.length;
    let companiesEnriched = 0;

    if (totalLeads > 0) {
      // Stage 2: Tier 1 Free Contact Discovery (45% -> 65%)
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.ENRICHING_CONTACTS,
          progressPercent: 45,
          consultanciesFiltered: qualified.consultanciesFiltered,
          companiesUpserted: qualified.companiesUpserted,
          statusMessage: `Tier 1: Running poster capture, website crawl, HR LinkedIn discovery & MX/SMTP checks for ${totalLeads} company lead(s)...`,
        },
      });

      for (let i = 0; i < totalLeads; i++) {
        const leadId = touchedLeadIds[i];
        try {
          await runTier1ContactDiscovery(leadId, run.id);
        } catch (err) {
          allWarnings.push(
            `Tier 1 discovery warning: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }

        const pct = Math.round(45 + ((i + 1) / totalLeads) * 20);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            statusMessage: `Tier 1 completed ${i + 1}/${totalLeads} companies...`,
          },
        });
      }

      // Stage 3: Automatic Tier 2 Paid Apify Profile Enrichment (65% -> 90%)
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          progressPercent: 65,
          statusMessage: `Tier 2: Running Apify Profile Enricher ($0.10 cap/lead) on leads missing direct contacts...`,
        },
      });

      for (let i = 0; i < totalLeads; i++) {
        const leadId = touchedLeadIds[i];
        try {
          const tier2Res = await runTier2ApifyProfileEnrichment(leadId, run.id);
          if (tier2Res.hasDirectContact) {
            companiesEnriched += 1;
          }
          if (tier2Res.error && !allWarnings.includes(tier2Res.error)) {
            allWarnings.push(`${tier2Res.companyName}: ${tier2Res.error}`);
          }
        } catch (err) {
          allWarnings.push(
            `Tier 2 Apify profile enrichment warning: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }

        const pct = Math.round(65 + ((i + 1) / totalLeads) * 25);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            companiesEnriched,
            statusMessage: `Tier 2 enriched ${i + 1}/${totalLeads} companies (${companiesEnriched} with direct contact)...`,
          },
        });
      }
    }

    const finalMessage = `Completed (${run.industryDomain}): ${apifyResult.jobs.length} signals, ${qualified.companiesUpserted} new companies (${qualified.duplicatesSkipped} duplicate jobs skipped), ${companiesEnriched}/${totalLeads} with direct contacts via Apify Tiers 1-2, ${qualified.consultanciesFiltered} consultancies filtered.`;

    // Stage 4: Complete (100%)
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.COMPLETED,
        progressPercent: 100,
        jobsFound: apifyResult.jobs.length,
        consultanciesFiltered: qualified.consultanciesFiltered,
        companiesUpserted: qualified.companiesUpserted,
        companiesEnriched,
        warnings: allWarnings,
        statusMessage: finalMessage,
        completedAt: new Date(),
      },
    });

    await Promise.all([
      recordAppLog({
        level: allWarnings.length > 0 ? "WARN" : "INFO",
        source: "pipeline",
        message: `SearchRun ${run.id} ${finalMessage}`,
        metadata: {
          searchRunId: run.id,
          industryDomain: run.industryDomain,
          portals: run.portals,
          warningsCount: allWarnings.length,
        },
      }),
      recordActivityLog({
        userId: run.triggeredByUserId ?? null,
        action: "SCRAPE_RUN_COMPLETED",
        details: `${finalMessage}`,
        metadata: {
          searchRunId: run.id,
          industryDomain: run.industryDomain,
          locations: run.locations,
        },
      }),
    ]);

    if (run.campaignId) {
      await prisma.searchCampaign.update({
        where: { id: run.campaignId },
        data: { lastRunAt: new Date() },
      });
    }
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : "Pipeline execution failed.";
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.FAILED,
        errorMessage,
        warnings: allWarnings,
        statusMessage: `Failed: ${errorMessage}`,
      },
    });
    await recordAppLog({
      level: "ERROR",
      source: "pipeline",
      message: `SearchRun ${run.id} failed: ${errorMessage}`,
      metadata: {
        searchRunId: run.id,
        stack: err instanceof Error ? err.stack : undefined,
      },
    });
    throw err;
  }
}
