import { gzipSync } from "node:zlib";
import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { extractJobsViaApify } from "@/services/apifyService";
import { qualifyAndPersistJobs } from "@/services/geminiQualifier";
import {
  runTier1ContactDiscovery,
  runTier2ApifyProfileEnrichment,
} from "@/services/contactEnrichment";
import { uploadBufferToS3 } from "@/services/s3StorageService";

/**
 * Executes a SearchRun end-to-end (Apollo NEVER runs automatically):
 * 1. Multi-portal Apify job scrape & S3 raw dataset archival (10% -> 30%)
 * 2. AI filtering & deduplication via gemini-3.5-flash-lite (30% -> 45%)
 * 3. Steps 1-3 free/Gemini-grounded contact discovery (45% -> 65%)
 * 4. Step 4 strict paid Apify Profile Enricher gate ($0.05 cap, skipped if email/phone already found) (65% -> 90%)
 * 5. Complete (100%)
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

    // Archive compressed raw scrape snapshot to S3/R2 (non-fatal if S3 unconfigured)
    let s3ArchiveKey: string | null = null;
    if (apifyResult.rawDatasets.length > 0) {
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
              portalsData: apifyResult.rawDatasets,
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
        }
      } catch (archiveErr) {
        allWarnings.push(
          `Raw dataset S3 archive skipped: ${
            archiveErr instanceof Error ? archiveErr.message : String(archiveErr)
          }`
        );
      }
    }

    // Stage 1B: AI Filtering & Qualification via Gemini 3.5 Flash-Lite (30% -> 45%)
    await prisma.searchRun.update({
      where: { id: run.id },
      data: {
        status: SearchRunStatus.AI_FILTERING,
        progressPercent: 30,
        jobsFound: apifyResult.jobs.length,
        ...(s3ArchiveKey ? { s3ArchiveKey } : {}),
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
      // Stage 2: Steps 1-3 Free & Gemini Web Search Contact Discovery (45% -> 65%)
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          status: SearchRunStatus.ENRICHING_CONTACTS,
          progressPercent: 45,
          consultanciesFiltered: qualified.consultanciesFiltered,
          companiesUpserted: qualified.companiesUpserted,
          statusMessage: `Running poster capture, website/MX crawl & Gemini Web Search for ${totalLeads} lead(s)...`,
        },
      });

      for (let i = 0; i < totalLeads; i++) {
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

        const pct = Math.round(45 + ((i + 1) / totalLeads) * 20);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            statusMessage: `Steps 1-3 completed ${i + 1}/${totalLeads} companies...`,
          },
        });
      }

      // Stage 3: Step 4 Strict Paid Apify Profile Gate ($0.05 cap; skipped if Steps 1-3 found email/phone) (65% -> 90%)
      await prisma.searchRun.update({
        where: { id: run.id },
        data: {
          progressPercent: 65,
          statusMessage: `Running strict LinkedIn Profile gate (dev_fusion, skipped when email/phone exists) for ${totalLeads} lead(s)...`,
        },
      });

      for (let i = 0; i < totalLeads; i++) {
        const leadId = touchedLeadIds[i];
        try {
          const step4Res = await runTier2ApifyProfileEnrichment(leadId, run.id);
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

        const pct = Math.round(65 + ((i + 1) / totalLeads) * 25);
        await prisma.searchRun.update({
          where: { id: run.id },
          data: {
            progressPercent: pct,
            companiesEnriched,
            statusMessage: `Step 4 evaluated ${i + 1}/${totalLeads} companies (${companiesEnriched} with verified contact)...`,
          },
        });
      }
    }

    const finalMessage = `Completed (${run.industryDomain}): ${apifyResult.jobs.length} signals, ${qualified.companiesUpserted} new companies (${qualified.duplicatesSkipped} duplicate jobs skipped), ${companiesEnriched}/${totalLeads} with direct contact, ${qualified.consultanciesFiltered} consultancies filtered.`;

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
