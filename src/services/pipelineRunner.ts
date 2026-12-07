import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAppLog } from "@/lib/telemetry";
import { extractJobsViaApify } from "@/services/apifyService";
import { qualifyAndPersistJobs } from "@/services/geminiQualifier";
import { enrichCompanyViaApollo } from "@/services/apolloEnrichment";

/**
 * Executes a SearchRun end-to-end:
 * 1. Apify multi-portal date-filtered extraction
 * 2. Gemini 2.5 Flash qualification, deduplication & pitch generation
 * 3. Apollo.io HR enrichment + DNS MX verification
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
    // Stage 1: Scraping Portals via Apify
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.SCRAPING_PORTALS,
        progressPercent: 15,
        statusMessage: `Extracting ${run.portals.join(", ")} job postings via Apify (${run.dateFilterType.replace(/_/g, " ")})...`,
      },
    });

    const apifyResult = await extractJobsViaApify({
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

    // Stage 2: AI Filtering & Qualification via Gemini
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.AI_FILTERING,
        progressPercent: 50,
        jobsFound: apifyResult.jobs.length,
        statusMessage:
          apifyResult.jobs.length > 0
            ? `Found ${apifyResult.jobs.length} date-matched posting(s) (filtered ${apifyResult.filteredOutByDate} outside timeframe). Qualifying via Gemini...`
            : "No new postings returned from Apify; finalizing run...",
      },
    });

    const qualified = await qualifyAndPersistJobs({
      jobs: apifyResult.jobs,
      excludeConsultancies: run.excludeConsultancies,
      model,
      searchRunId: run.id,
    });

    allWarnings.push(...qualified.warnings);

    // Stage 3: Decision-Maker Enrichment via Apollo + MX check
    const totalToEnrich = qualified.touchedLeadIds.length;
    let companiesEnriched = 0;

    if (totalToEnrich > 0) {
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.ENRICHING_CONTACTS,
          progressPercent: 65,
          consultanciesFiltered: qualified.consultanciesFiltered,
          companiesUpserted: qualified.companiesUpserted,
          statusMessage: `Enriching HR contacts for ${totalToEnrich} company lead(s) via Apollo + MX validation...`,
        },
      });

      for (let i = 0; i < totalToEnrich; i++) {
        const leadId = qualified.touchedLeadIds[i];
        try {
          const enrichRes = await enrichCompanyViaApollo(leadId, {
            searchRunId: run.id,
          });
          if (enrichRes.warning && !allWarnings.includes(enrichRes.warning)) {
            allWarnings.push(enrichRes.warning);
          }
          if (!enrichRes.skipped) {
            companiesEnriched += 1;
          }
        } catch (err) {
          allWarnings.push(
            `Apollo enrichment warning: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }

        const pct = Math.round(65 + ((i + 1) / totalToEnrich) * 30);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            companiesEnriched,
            statusMessage: `Enriched ${i + 1}/${totalToEnrich} hiring companies...`,
          },
        });
      }
    }

    const finalMessage = `Completed: ${apifyResult.jobs.length} signals, ${qualified.companiesUpserted} new companies, ${companiesEnriched} enriched, ${qualified.consultanciesFiltered} consultancies filtered.`;

    // Completed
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

    await recordAppLog({
      level: allWarnings.length > 0 ? "WARN" : "INFO",
      source: "pipeline",
      message: `SearchRun ${run.id} ${finalMessage}`,
      metadata: {
        searchRunId: run.id,
        portals: run.portals,
        warningsCount: allWarnings.length,
      },
    });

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
