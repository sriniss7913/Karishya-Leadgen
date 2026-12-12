import { gzipSync } from "node:zlib";
import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { extractJobsViaApify } from "@/services/apifyService";
import { qualifyAndPersistJobs } from "@/services/geminiQualifier";
import {
  runGoogleMapsPhoneFallbackBatch,
  runTier1ContactDiscovery,
  runTier2ApifyProfileEnrichment,
} from "@/services/contactEnrichment";
import { uploadBufferToS3 } from "@/services/s3StorageService";
import { appendRunLog } from "@/services/runLogger";
import { getPipelineConfig } from "@/lib/settings";
import { RunCancelledError, throwIfRunCancelled } from "@/lib/cancellation";
import { GENERIC_STAGE_LABELS } from "@/lib/runSanitizer";
import { formatInrFromUsd } from "@/lib/utils";

/**
 * Executes a SearchRun end-to-end (Apollo NEVER runs automatically):
 * 1. Multi-portal Apify job scrape & S3 raw dataset archival (10% -> 30%)
 * 2. AI filtering & deduplication via gemini-3.5-flash-lite (50%)
 * 3. Steps 1-3 free/Gemini-grounded contact discovery (70%)
 * 4. Step 4 strict paid Apify Profile Enricher gate (90%)
 * 5. Complete (100%) / Cancelled
 */
export async function executeSearchRun(
  searchRunId: string,
  model?: string,
  signal?: AbortSignal
): Promise<void> {
  const run = await prisma.searchRun.findUnique({
    where: { id: searchRunId },
  });

  if (!run) {
    throw new Error(`SearchRun not found: ${searchRunId}`);
  }

  if (run.status === SearchRunStatus.CANCELLED || signal?.aborted) {
    throw new RunCancelledError("Cancelled by user");
  }

  const allWarnings: string[] = [];
  const pipelineConfig = await getPipelineConfig();
  const TARGET_NET_NEW_COMPANIES = pipelineConfig.targetLeadsPerRun;
  const MAX_SCRAPE_ROUNDS = 4;

  try {
    await throwIfRunCancelled(run.id, signal);

    // Stage 1A: Multi-Portal Job Scrape via Apify (10% -> 30%)
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.SCRAPING_PORTALS,
        progressPercent: 10,
        currentStage: GENERIC_STAGE_LABELS.INITIALIZING,
        statusMessage: `Extracting ${run.portals.join(", ")} job postings via Apify (${run.dateFilterType.replace(/_/g, " ")})...`,
      },
    });

    await appendRunLog(run.id, {
      level: "INFO",
      source: "APIFY",
      message: `Starting SearchRun (${run.industryDomain}) across ${run.portals.join(", ")} for [${run.locations.join(", ")}] (${run.dateFilterType.replace(/_/g, " ")}) • Target=${TARGET_NET_NEW_COMPANIES} leads/run (${pipelineConfig.targetLeadsPerPortal}/portal).`,
      meta: {
        industryDomain: run.industryDomain,
        portals: run.portals,
        locations: run.locations,
        targetRoles: run.targetRoles,
        dateFilterType: run.dateFilterType,
        jobsPerPortal: run.jobsPerPortal,
        maxChargeUsd: run.maxChargeUsd,
        activePipelineConfig: {
          targetLeadsPerRun: pipelineConfig.targetLeadsPerRun,
          targetLeadsPerPortal: pipelineConfig.targetLeadsPerPortal,
          perActorRawLimit: pipelineConfig.perActorRawLimit,
        },
      },
    });

    const usedRoles = new Set<string>();
    const touchedLeadIdSet = new Set<string>();
    const cumulativeRawDatasets: Array<{
      round: number;
      portal: string;
      items: unknown[];
    }> = [];

    let totalJobsFound = 0;
    let totalRawScraped = 0;
    let totalValidSchema = 0;
    let totalFilteredOutByDate = 0;
    let totalGraceBuffered = 0;
    let totalFilteredOutByRole = 0;
    let totalDuplicatesSkipped = 0;
    let totalBlacklistedSkipped = 0;
    let totalConsultanciesFiltered = 0;
    let totalDirectCompanies = 0;
    let totalCompaniesUpserted = 0;
    let totalApifyCostUsd = 0;

    for (let round = 1; round <= MAX_SCRAPE_ROUNDS; round++) {
      await throwIfRunCancelled(run.id, signal);
      const remainingTarget = TARGET_NET_NEW_COMPANIES - totalCompaniesUpserted;
      if (remainingTarget <= 0) break;

      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.SCRAPING_PORTALS,
          progressPercent: round === 1 ? 30 : Math.min(40, 28 + round * 3),
          currentStage: GENERIC_STAGE_LABELS.SCRAPING,
          jobsFound: totalJobsFound,
          consultanciesFiltered: totalConsultanciesFiltered,
          companiesUpserted: totalCompaniesUpserted,
          ...(round > 1
            ? {
                statusMessage: `Catch-up Round ${round}: fetched ${totalCompaniesUpserted}/${TARGET_NET_NEW_COMPANIES} unique companies so far — querying next role batch...`,
              }
            : {}),
        },
      });

      if (round > 1) {
        await appendRunLog(run.id, {
          level: "INFO",
          source: "APIFY",
          message: `Catch-up Round ${round}: currently at ${totalCompaniesUpserted}/${TARGET_NET_NEW_COMPANIES} net-new companies. Launching next batch of unused ${run.industryDomain} roles...`,
          meta: {
            round,
            totalCompaniesUpserted,
            remainingTarget,
            excludedRolesCount: usedRoles.size,
          },
        });
      }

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
        excludeRoles: Array.from(usedRoles),
        roundNumber: round,
        companySizeTiers: run.companySizeTiers,
        perActorRawLimit: pipelineConfig.perActorRawLimit,
        signal,
      });

      await throwIfRunCancelled(run.id, signal);

      for (const r of apifyResult.sampledRoles) {
        usedRoles.add(r);
      }

      allWarnings.push(...apifyResult.warnings);
      for (const ds of apifyResult.rawDatasets) {
        cumulativeRawDatasets.push({ round, ...ds });
      }

      totalJobsFound += apifyResult.jobs.length;
      totalRawScraped += apifyResult.rawScrapedCount;
      totalValidSchema += apifyResult.validNormalizedCount;
      totalFilteredOutByDate += apifyResult.filteredOutByDate;
      totalGraceBuffered += apifyResult.graceBufferedCount;
      totalFilteredOutByRole += apifyResult.filteredOutByRole;
      totalApifyCostUsd += apifyResult.totalCostUsd;

      // Stage 1B: AI Filtering & Qualification via Gemini 3.5 Flash-Lite
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.AI_FILTERING,
          progressPercent: 50,
          currentStage: GENERIC_STAGE_LABELS.FILTERING,
          jobsFound: totalJobsFound,
          statusMessage:
            apifyResult.jobs.length > 0
              ? `Round ${round}: qualifying ${apifyResult.jobs.length} posting(s) (${apifyResult.graceBufferedCount} in +3d grace buffer)...`
              : `Round ${round}: no new postings returned; checking catch-up eligibility...`,
        },
      });

      const qualified = await qualifyAndPersistJobs({
        jobs: apifyResult.jobs,
        excludeConsultancies: run.excludeConsultancies,
        industryDomain: run.industryDomain,
        companySizeTiers: run.companySizeTiers,
        model,
        searchRunId: run.id,
        triggeredByUserId: run.triggeredByUserId,
        maxNetNewCompanies: remainingTarget,
      });

      allWarnings.push(...qualified.warnings);
      for (const id of qualified.touchedLeadIds) {
        touchedLeadIdSet.add(id);
      }

      totalDuplicatesSkipped += qualified.duplicatesSkipped;
      totalBlacklistedSkipped += qualified.blacklistedSkipped;
      totalConsultanciesFiltered += qualified.consultanciesFiltered;
      totalDirectCompanies += qualified.directCompaniesCount;
      totalCompaniesUpserted += qualified.companiesUpserted;

      if (totalCompaniesUpserted >= TARGET_NET_NEW_COMPANIES) {
        break;
      }
      if (apifyResult.skippedDueToMissingToken || apifyResult.usedExplicitRoles) {
        break;
      }
      if (apifyResult.remainingRolesCount === 0) {
        await appendRunLog(run.id, {
          level: "INFO",
          source: "FILTER",
          message: `All domain role batches exhausted for ${run.industryDomain} at ${totalCompaniesUpserted}/${TARGET_NET_NEW_COMPANIES} net-new companies.`,
        });
        break;
      }
      if (run.maxChargeUsd > 0 && totalApifyCostUsd >= run.maxChargeUsd) {
        await appendRunLog(run.id, {
          level: "WARN",
          source: "APIFY",
          message: `Stopping catch-up loop at Round ${round}: Apify spend (${formatInrFromUsd(totalApifyCostUsd)}) reached budget cap (${formatInrFromUsd(run.maxChargeUsd)}).`,
        });
        break;
      }
    }

    // Archive compressed raw scrape snapshot across all rounds to S3/R2 (non-fatal if S3 unconfigured)
    let s3ArchiveKey: string | null = null;
    if (cumulativeRawDatasets.length > 0) {
      try {
        const dateStamp = new Date().toISOString().slice(0, 10);
        const archiveKey = `raw-scrapes/${dateStamp}/${run.id}.json.gz`;
        const compressed = gzipSync(
          Buffer.from(
            JSON.stringify({
              searchRunId: run.id,
              industryDomain: run.industryDomain,
              locations: run.locations,
              portals: run.portals,
              archivedAt: new Date().toISOString(),
              portalsData: cumulativeRawDatasets,
            }),
            "utf8"
          )
        );
        const archived = await uploadBufferToS3({
          key: archiveKey,
          body: compressed,
          contentType: "application/gzip",
        });
        if (!archived.skipped) {
          s3ArchiveKey = archived.key;
          await appendRunLog(run.id, {
            level: "INFO",
            source: "DB_SAVE",
            message: `Archived raw Apify scrape dataset to S3 (${archived.key}).`,
            meta: { s3ArchiveKey: archived.key },
          });
        }
      } catch (archiveErr) {
        allWarnings.push(
          `Raw dataset S3 archive skipped: ${
            archiveErr instanceof Error ? archiveErr.message : String(archiveErr)
          }`
        );
      }
    }

    if (s3ArchiveKey) {
      await prisma.searchRun.update({
        where: { id: run.id },
        data: { s3ArchiveKey },
      });
    }

    await appendRunLog(run.id, {
      level: "INFO",
      source: "FILTER",
      message: `Funnel: Raw Scraped: ${totalRawScraped} -> Valid Schema: ${totalValidSchema} -> Within Window (+1–3d buffer=${totalGraceBuffered}): ${totalJobsFound} -> Non-Consultancy Direct Companies: ${totalDirectCompanies} -> Net-New Unique Saved: ${totalCompaniesUpserted}/${TARGET_NET_NEW_COMPANIES}`,
      meta: {
        targetLeadsPerRun: TARGET_NET_NEW_COMPANIES,
        rawScrapedCount: totalRawScraped,
        validNormalizedCount: totalValidSchema,
        filteredOutByDate: totalFilteredOutByDate,
        graceBufferedCount: totalGraceBuffered,
        filteredOutByRole: totalFilteredOutByRole,
        inWindowCount: totalJobsFound,
        duplicatesSkipped: totalDuplicatesSkipped,
        blacklistedSkipped: totalBlacklistedSkipped,
        consultanciesFiltered: totalConsultanciesFiltered,
        directCompaniesCount: totalDirectCompanies,
        companiesUpserted: totalCompaniesUpserted,
      },
    });

    const touchedLeadIds = Array.from(touchedLeadIdSet);
    const totalLeads = touchedLeadIds.length;
    let companiesEnriched = 0;

    if (totalLeads > 0) {
      await throwIfRunCancelled(run.id, signal);

      // Stage 2: Steps 1-3 Free & Gemini Web Search Contact Discovery (70%)
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.ENRICHING_CONTACTS,
          progressPercent: 60,
          currentStage: GENERIC_STAGE_LABELS.TIER1,
          consultanciesFiltered: totalConsultanciesFiltered,
          companiesUpserted: totalCompaniesUpserted,
          statusMessage: `Running poster capture, website/MX crawl & Gemini Web Search for ${totalLeads} lead(s)...`,
        },
      });

      for (let i = 0; i < totalLeads; i++) {
        await throwIfRunCancelled(run.id, signal);
        const leadId = touchedLeadIds[i];
        try {
          await runTier1ContactDiscovery(leadId, run.id);
        } catch (err) {
          allWarnings.push(
            `Contact waterfall Steps 1-3 warning: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }

        const pct = Math.round(60 + ((i + 1) / totalLeads) * 15);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            currentStage: GENERIC_STAGE_LABELS.TIER1,
            statusMessage: `Steps 1-3 completed ${i + 1}/${totalLeads} companies...`,
          },
        });
      }

      await throwIfRunCancelled(run.id, signal);

      // Stage 2B: Gated Google Maps Phone Enrichment Fallback (75% -> 80%)
      if (pipelineConfig.enableGoogleMapsPhoneFallback) {
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: 78,
            currentStage: GENERIC_STAGE_LABELS.TIER2,
            statusMessage: `Checking Google Maps fallback for leads missing Indian phone numbers...`,
          },
        });
        await runGoogleMapsPhoneFallbackBatch({
          companyLeadIds: touchedLeadIds,
          searchRunId: run.id,
          maxLookups: pipelineConfig.googleMapsMaxLookupsPerRun,
          signal,
        });
      }

      await throwIfRunCancelled(run.id, signal);

      // Stage 3: Targeted HarvestAPI LinkedIn Decision-Maker Fallback (80% -> 95%)
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          progressPercent: 80,
          currentStage: GENERIC_STAGE_LABELS.TIER2,
          statusMessage: `Running targeted senior decision-maker lookup for ${totalLeads} lead(s)...`,
        },
      });

      const step4MaxCap = pipelineConfig.harvestMaxCompaniesPerRun;
      let step4TriggeredCount = 0;

      for (let i = 0; i < totalLeads; i++) {
        await throwIfRunCancelled(run.id, signal);
        const leadId = touchedLeadIds[i];
        try {
          const step4Res = await runTier2ApifyProfileEnrichment(
            leadId,
            run.id,
            {
              skipPaidApifyCall:
                !pipelineConfig.enableHarvestDecisionMakerFallback ||
                step4TriggeredCount >= step4MaxCap,
              capLimit: step4MaxCap,
            }
          );
          if (step4Res.didTriggerApify) {
            step4TriggeredCount += 1;
          }
          if (step4Res.hasDirectContact) {
            companiesEnriched += 1;
          }
          if (step4Res.error && !allWarnings.includes(step4Res.error)) {
            allWarnings.push(`${step4Res.companyName}: ${step4Res.error}`);
          }
        } catch (err) {
          allWarnings.push(
            `Step 4 Apify profile gate warning: ${
              err instanceof Error ? err.message : String(err)
            }`
          );
        }

        const pct = Math.round(80 + ((i + 1) / totalLeads) * 15);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            currentStage: GENERIC_STAGE_LABELS.TIER2,
            companiesEnriched,
            statusMessage: `Step 4 evaluated ${i + 1}/${totalLeads} companies (${companiesEnriched} with verified contact)...`,
          },
        });
      }
    }

    await throwIfRunCancelled(run.id, signal);

    const finalMessage = `Completed (${run.industryDomain}): ${totalJobsFound} signals, ${totalCompaniesUpserted} new companies (${totalDuplicatesSkipped} duplicate jobs skipped), ${companiesEnriched}/${totalLeads} with direct contact, ${totalConsultanciesFiltered} consultancies filtered.`;

    const usageAgg = await prisma.apiUsageEvent.aggregate({
      where: { searchRunId: run.id },
      _sum: { costUsd: true, totalTokens: true },
    });
    const totalRunCostUsd = usageAgg._sum.costUsd ?? totalApifyCostUsd ?? 0;
    const totalRunTokens = usageAgg._sum.totalTokens ?? 0;

    await appendRunLog(run.id, {
      level: "SUCCESS",
      source: "DB_SAVE",
      message: `${finalMessage} Total API cost: ${formatInrFromUsd(totalRunCostUsd)} (${totalRunTokens} AI tokens).`,
      meta: {
        totalCostInr: formatInrFromUsd(totalRunCostUsd),
        totalCostUsd: totalRunCostUsd,
        totalTokens: totalRunTokens,
        jobsFound: totalJobsFound,
        companiesUpserted: totalCompaniesUpserted,
        companiesEnriched,
        consultanciesFiltered: totalConsultanciesFiltered,
        warningsCount: allWarnings.length,
      },
    });

    const finalMessageWithCost = `${finalMessage} Cost: ${formatInrFromUsd(totalRunCostUsd)}`;

    // Stage 4: Complete (100%)
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.COMPLETED,
        progressPercent: 100,
        currentStage: GENERIC_STAGE_LABELS.COMPLETED,
        jobsFound: totalJobsFound,
        consultanciesFiltered: totalConsultanciesFiltered,
        companiesUpserted: totalCompaniesUpserted,
        companiesEnriched,
        warnings: allWarnings,
        statusMessage: finalMessageWithCost,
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
    if (err instanceof RunCancelledError || signal?.aborted) {
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.CANCELLED,
          currentStage: GENERIC_STAGE_LABELS.CANCELLED,
          statusMessage: "Cancelled by user.",
          completedAt: new Date(),
        },
      });
      await appendRunLog(run.id, {
        level: "WARN",
        source: "DB_SAVE",
        message: "[PIPELINE] Run cancelled by user",
      });
      throw err instanceof RunCancelledError
        ? err
        : new RunCancelledError("Cancelled by user");
    }

    const errorMessage =
      err instanceof Error ? err.message : "Pipeline execution failed.";
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.FAILED,
        currentStage: GENERIC_STAGE_LABELS.FAILED,
        errorMessage,
        warnings: allWarnings,
        statusMessage: `Failed: ${errorMessage}`,
      },
    });
    await appendRunLog(run.id, {
      level: "ERROR",
      source: "DB_SAVE",
      message: `SearchRun failed: ${errorMessage}`,
      meta: { errorMessage },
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
