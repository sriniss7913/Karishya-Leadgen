import { gunzipSync, gzipSync } from "node:zlib";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { recordAppLog } from "@/lib/telemetry";
import {
  deleteS3Objects,
  getS3ObjectBuffer,
  headS3Object,
  isS3Configured,
  listS3Objects,
  uploadBufferToS3,
} from "@/services/s3StorageService";

export type SnapshotTrigger = "manual" | "scheduled" | "pre_restore";

export interface SnapshotCounts {
  users: number;
  pipelineConfigs: number;
  searchRuns: number;
  companyLeads: number;
  decisionMakers: number;
  jobSignals: number;
  outreachLogs: number;
}

export interface R2SnapshotSummary {
  key: string;
  trigger: SnapshotTrigger;
  createdAt: string;
  sizeKb: number;
  counts: {
    companyLeads: number;
    decisionMakers: number;
    jobSignals: number;
  };
}

interface SnapshotPayloadV1 {
  version: 1;
  createdAt: string;
  trigger: SnapshotTrigger;
  counts: SnapshotCounts;
  data: {
    users: Array<Record<string, unknown>>;
    pipelineConfigs: Array<Record<string, unknown>>;
    searchCampaigns?: Array<Record<string, unknown>>;
    searchRuns: Array<Record<string, unknown>>;
    companyLeads: Array<Record<string, unknown>>;
    decisionMakers: Array<Record<string, unknown>>;
    jobSignals: Array<Record<string, unknown>>;
    outreachLogs?: Array<Record<string, unknown>>;
  };
}

const BACKUP_PREFIX = "backups/db/";
const RETENTION_DAYS = 30;

function formatSnapshotTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(
    date.getUTCDate()
  )}_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(
    date.getUTCSeconds()
  )}`;
}

function parseDateOrNull(val: unknown): Date | null {
  if (!val) return null;
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseDateOrNow(val: unknown): Date {
  return parseDateOrNull(val) ?? new Date();
}

export async function createR2Snapshot(trigger: SnapshotTrigger): Promise<{
  ok: boolean;
  key: string;
  url: string | null;
  sizeKb: number;
  skipped: boolean;
  createdAt: string;
  counts: SnapshotCounts;
  prunedCount: number;
}> {
  const now = new Date();
  const createdAt = now.toISOString();
  const key = `${BACKUP_PREFIX}leadgen_backup_${formatSnapshotTimestamp(
    now
  )}.json.gz`;

  const [
    users,
    pipelineConfigs,
    searchCampaigns,
    searchRuns,
    companyLeads,
    decisionMakers,
    jobSignals,
    outreachLogs,
  ] = await Promise.all([
    prisma.user.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.pipelineConfig.findMany(),
    prisma.searchCampaign.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.searchRun.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.companyLead.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.decisionMaker.findMany({ orderBy: { createdAt: "asc" } }),
    prisma.jobSignal.findMany({ orderBy: { discoveredAt: "asc" } }),
    prisma.outreachLog.findMany({ orderBy: { sentAt: "asc" } }),
  ]);

  const counts: SnapshotCounts = {
    users: users.length,
    pipelineConfigs: pipelineConfigs.length,
    searchRuns: searchRuns.length,
    companyLeads: companyLeads.length,
    decisionMakers: decisionMakers.length,
    jobSignals: jobSignals.length,
    outreachLogs: outreachLogs.length,
  };

  const payload: SnapshotPayloadV1 = {
    version: 1,
    createdAt,
    trigger,
    counts,
    data: {
      users: users as unknown as Array<Record<string, unknown>>,
      pipelineConfigs: pipelineConfigs as unknown as Array<Record<string, unknown>>,
      searchCampaigns: searchCampaigns as unknown as Array<Record<string, unknown>>,
      searchRuns: searchRuns as unknown as Array<Record<string, unknown>>,
      companyLeads: companyLeads as unknown as Array<Record<string, unknown>>,
      decisionMakers: decisionMakers as unknown as Array<Record<string, unknown>>,
      jobSignals: jobSignals as unknown as Array<Record<string, unknown>>,
      outreachLogs: outreachLogs as unknown as Array<Record<string, unknown>>,
    },
  };

  const compressed = gzipSync(Buffer.from(JSON.stringify(payload), "utf8"));
  const sizeKb = Math.max(1, Math.round(compressed.byteLength / 1024));

  const uploaded = await uploadBufferToS3({
    key,
    body: compressed,
    contentType: "application/gzip",
    metadata: {
      trigger,
      createdat: createdAt,
      companies: String(counts.companyLeads),
      contacts: String(counts.decisionMakers),
      jobs: String(counts.jobSignals),
    },
  });

  let prunedCount = 0;
  if (!uploaded.skipped) {
    try {
      const cutoffMs = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
      const existing = await listS3Objects(BACKUP_PREFIX);
      const expiredKeys = existing
        .filter(
          (obj) =>
            obj.key !== key &&
            obj.key.endsWith(".json.gz") &&
            obj.lastModified &&
            obj.lastModified.getTime() < cutoffMs
        )
        .map((obj) => obj.key);

      if (expiredKeys.length > 0) {
        prunedCount = await deleteS3Objects(expiredKeys);
      }
    } catch (pruneErr) {
      console.warn("[BackupService] Snapshot retention prune warning:", pruneErr);
    }

    await recordAppLog({
      level: "INFO",
      source: "backup",
      message: `Created R2 DB snapshot (${trigger}): ${key} (${sizeKb} KB, ${counts.companyLeads} companies).`,
      metadata: { key, trigger, sizeKb, counts, prunedCount },
    });
  }

  return {
    ok: !uploaded.skipped,
    key,
    url: uploaded.url,
    sizeKb,
    skipped: uploaded.skipped,
    createdAt,
    counts,
    prunedCount,
  };
}

export async function listR2Snapshots(): Promise<R2SnapshotSummary[]> {
  if (!isS3Configured()) {
    return [];
  }

  const objects = await listS3Objects(BACKUP_PREFIX);
  const snapshots = objects
    .filter((obj) => obj.key.endsWith(".json.gz"))
    .sort((a, b) => {
      const aTime = a.lastModified?.getTime() ?? 0;
      const bTime = b.lastModified?.getTime() ?? 0;
      if (bTime !== aTime) return bTime - aTime;
      return b.key.localeCompare(a.key);
    })
    .slice(0, 50);

  const enriched = await Promise.all(
    snapshots.map(async (obj) => {
      let meta: Record<string, string> = {};
      try {
        meta = await headS3Object(obj.key);
      } catch {
        meta = {};
      }

      const rawTrigger = meta.trigger;
      const trigger: SnapshotTrigger =
        rawTrigger === "scheduled" || rawTrigger === "pre_restore"
          ? rawTrigger
          : "manual";

      const createdAt =
        meta.createdat ||
        obj.lastModified?.toISOString() ||
        new Date().toISOString();

      return {
        key: obj.key,
        trigger,
        createdAt,
        sizeKb: Math.max(1, Math.round(obj.size / 1024)),
        counts: {
          companyLeads: Number.parseInt(meta.companies ?? "0", 10) || 0,
          decisionMakers: Number.parseInt(meta.contacts ?? "0", 10) || 0,
          jobSignals: Number.parseInt(meta.jobs ?? "0", 10) || 0,
        },
      };
    })
  );

  return enriched;
}

export async function restoreR2Snapshot(snapshotKey: string): Promise<{
  restoredCompanies: number;
  restoredDecisionMakers: number;
  restoredJobSignals: number;
  preRestoreSnapshotKey: string;
}> {
  if (
    !snapshotKey ||
    !snapshotKey.startsWith(BACKUP_PREFIX) ||
    !snapshotKey.endsWith(".json.gz")
  ) {
    throw new Error("Invalid snapshot key.");
  }

  // Always create a safety checkpoint before restoring
  const preRestore = await createR2Snapshot("pre_restore");

  const gzBuffer = await getS3ObjectBuffer(snapshotKey);
  const jsonStr = gunzipSync(gzBuffer).toString("utf8");
  const parsed = JSON.parse(jsonStr) as SnapshotPayloadV1;

  if (!parsed || parsed.version !== 1 || !parsed.data) {
    throw new Error("Unsupported or corrupted snapshot payload.");
  }

  const data = parsed.data;
  const users = Array.isArray(data.users) ? data.users : [];
  const pipelineConfigs = Array.isArray(data.pipelineConfigs)
    ? data.pipelineConfigs
    : [];
  const searchCampaigns = Array.isArray(data.searchCampaigns)
    ? data.searchCampaigns
    : [];
  const searchRuns = Array.isArray(data.searchRuns) ? data.searchRuns : [];
  const companyLeads = Array.isArray(data.companyLeads) ? data.companyLeads : [];
  const decisionMakers = Array.isArray(data.decisionMakers)
    ? data.decisionMakers
    : [];
  const jobSignals = Array.isArray(data.jobSignals) ? data.jobSignals : [];
  const outreachLogs = Array.isArray(data.outreachLogs) ? data.outreachLogs : [];

  await prisma.$transaction(
    async (tx) => {
      // 1. Users
      for (const u of users) {
        const id = String(u.id);
        const email = String(u.email);
        await tx.user.upsert({
          where: { id },
          create: {
            id,
            email,
            fullName: String(u.fullName ?? email),
            hashedPassword: String(u.hashedPassword ?? ""),
            role: String(u.role ?? "user"),
            isApproved: Boolean(u.isApproved),
            isActive: u.isActive !== false,
            dailyApiLimit: Number(u.dailyApiLimit ?? 40),
            apiCallsToday: Number(u.apiCallsToday ?? 0),
            apiUsageResetDate: parseDateOrNow(u.apiUsageResetDate),
            createdAt: parseDateOrNow(u.createdAt),
          },
          update: {
            fullName: String(u.fullName ?? email),
            role: String(u.role ?? "user"),
            isApproved: Boolean(u.isApproved),
            isActive: u.isActive !== false,
            dailyApiLimit: Number(u.dailyApiLimit ?? 40),
          },
        });
      }

      // 2. PipelineConfig
      for (const cfg of pipelineConfigs) {
        const id = String(cfg.id ?? "global");
        await tx.pipelineConfig.upsert({
          where: { id },
          create: {
            id,
            targetLeadsPerRun: Number(cfg.targetLeadsPerRun ?? 40),
            targetLeadsPerPortal: Number(cfg.targetLeadsPerPortal ?? 10),
            perActorRawLimit: (cfg.perActorRawLimit ?? {
              linkedin: 30,
              naukri: 30,
              indeed: 30,
              shine: 30,
              linkedinProfileEnricher: 10,
            }) as Prisma.InputJsonValue,
            updatedBy: cfg.updatedBy ? String(cfg.updatedBy) : null,
          },
          update: {
            targetLeadsPerRun: Number(cfg.targetLeadsPerRun ?? 40),
            targetLeadsPerPortal: Number(cfg.targetLeadsPerPortal ?? 10),
            perActorRawLimit: (cfg.perActorRawLimit ?? {
              linkedin: 30,
              naukri: 30,
              indeed: 30,
              shine: 30,
              linkedinProfileEnricher: 10,
            }) as Prisma.InputJsonValue,
            updatedBy: cfg.updatedBy ? String(cfg.updatedBy) : null,
          },
        });
      }

      // 3. SearchCampaigns (optional FK target for SearchRun)
      for (const camp of searchCampaigns) {
        const id = String(camp.id);
        await tx.searchCampaign.upsert({
          where: { id },
          create: {
            id,
            name: String(camp.name ?? "Restored Campaign"),
            industryDomain: String(camp.industryDomain ?? "IT & Software"),
            targetRoles: Array.isArray(camp.targetRoles)
              ? camp.targetRoles.map(String)
              : [],
            locations: Array.isArray(camp.locations)
              ? camp.locations.map(String)
              : [],
            portals: Array.isArray(camp.portals)
              ? camp.portals.map(String)
              : [],
            dateFilterType: (camp.dateFilterType as never) ?? "PAST_7D",
            isActive: camp.isActive !== false,
            lastRunAt: parseDateOrNull(camp.lastRunAt),
            createdAt: parseDateOrNow(camp.createdAt),
          },
          update: {
            name: String(camp.name ?? "Restored Campaign"),
            industryDomain: String(camp.industryDomain ?? "IT & Software"),
            isActive: camp.isActive !== false,
          },
        });
      }

      // 4. SearchRuns
      for (const run of searchRuns) {
        const id = String(run.id);
        await tx.searchRun.upsert({
          where: { id },
          create: {
            id,
            campaignId: run.campaignId ? String(run.campaignId) : null,
            triggeredByUserId: run.triggeredByUserId
              ? String(run.triggeredByUserId)
              : null,
            industryDomain: String(run.industryDomain ?? "IT & Software"),
            targetRoles: Array.isArray(run.targetRoles)
              ? run.targetRoles.map(String)
              : [],
            locations: Array.isArray(run.locations)
              ? run.locations.map(String)
              : [],
            portals: Array.isArray(run.portals) ? run.portals.map(String) : [],
            excludeConsultancies: run.excludeConsultancies !== false,
            jobsPerPortal: Number(run.jobsPerPortal ?? 25),
            queryHash: String(run.queryHash ?? id),
            dateFilterType: (run.dateFilterType as never) ?? "PAST_7D",
            customStartDate: parseDateOrNull(run.customStartDate),
            customEndDate: parseDateOrNull(run.customEndDate),
            maxChargeUsd: Number(run.maxChargeUsd ?? 0.25),
            status: (run.status as never) ?? "COMPLETED",
            progressPercent: Number(run.progressPercent ?? 100),
            currentStage: String(run.currentStage ?? "Completed"),
            statusMessage: String(run.statusMessage ?? "Restored from snapshot"),
            jobsFound: Number(run.jobsFound ?? 0),
            consultanciesFiltered: Number(run.consultanciesFiltered ?? 0),
            companiesUpserted: Number(run.companiesUpserted ?? 0),
            companiesEnriched: Number(run.companiesEnriched ?? 0),
            warnings: Array.isArray(run.warnings)
              ? run.warnings.map(String)
              : [],
            errorMessage: run.errorMessage ? String(run.errorMessage) : null,
            runLogs: (run.runLogs ?? []) as Prisma.InputJsonValue,
            s3ArchiveKey: run.s3ArchiveKey ? String(run.s3ArchiveKey) : null,
            createdAt: parseDateOrNow(run.createdAt),
            completedAt: parseDateOrNull(run.completedAt),
          },
          update: {
            status: (run.status as never) ?? "COMPLETED",
            progressPercent: Number(run.progressPercent ?? 100),
            companiesUpserted: Number(run.companiesUpserted ?? 0),
            companiesEnriched: Number(run.companiesEnriched ?? 0),
          },
        });
      }

      // 5. CompanyLeads (ensure deletedAt: null on restore)
      for (const lead of companyLeads) {
        const id = String(lead.id);
        const commonFields = {
          companyName: String(lead.companyName),
          normalizedName: String(lead.normalizedName),
          website: lead.website ? String(lead.website) : null,
          domain: lead.domain ? String(lead.domain) : null,
          linkedinUrl: lead.linkedinUrl ? String(lead.linkedinUrl) : null,
          industry: lead.industry ? String(lead.industry) : null,
          industryDomain: String(lead.industryDomain ?? "Other"),
          companySize: lead.companySize ? String(lead.companySize) : null,
          employeeCount:
            typeof lead.employeeCount === "number" ? lead.employeeCount : null,
          companySizeLabel: lead.companySizeLabel
            ? String(lead.companySizeLabel)
            : null,
          isConsultancy: Boolean(lead.isConsultancy),
          isBlacklisted: Boolean(lead.isBlacklisted),
          leadScore: Number(lead.leadScore ?? 30),
          status: (lead.status as never) ?? "NEW",
          outreachPitch: String(lead.outreachPitch ?? ""),
          emailsSentCount: Number(lead.emailsSentCount ?? 0),
          lastEmailedAt: parseDateOrNull(lead.lastEmailedAt),
          lastEnrichedAt: parseDateOrNull(lead.lastEnrichedAt),
          apifyDeepScanStatus:
            (lead.apifyDeepScanStatus as never) ?? "PENDING",
          apifyDeepScanError: lead.apifyDeepScanError
            ? String(lead.apifyDeepScanError)
            : null,
          createdByUserId: lead.createdByUserId
            ? String(lead.createdByUserId)
            : null,
          updatedByUserId: lead.updatedByUserId
            ? String(lead.updatedByUserId)
            : null,
          deletedAt: null,
        };

        await tx.companyLead.upsert({
          where: { id },
          create: {
            id,
            ...commonFields,
            createdAt: parseDateOrNow(lead.createdAt),
          },
          update: commonFields,
        });
      }

      // 6. DecisionMakers
      for (const dm of decisionMakers) {
        const id = String(dm.id);
        const commonDm = {
          companyLeadId: String(dm.companyLeadId),
          fullName: String(dm.fullName),
          designation: String(dm.designation),
          email: dm.email ? String(dm.email) : null,
          emailStatus: dm.emailStatus ? String(dm.emailStatus) : null,
          phoneOrWhatsapp: dm.phoneOrWhatsapp
            ? String(dm.phoneOrWhatsapp)
            : null,
          phoneRevealStatus:
            (dm.phoneRevealStatus as never) ?? "NOT_REQUESTED",
          phoneSource: dm.phoneSource ? String(dm.phoneSource) : null,
          linkedinProfileUrl: dm.linkedinProfileUrl
            ? String(dm.linkedinProfileUrl)
            : null,
          apolloPersonId: dm.apolloPersonId ? String(dm.apolloPersonId) : null,
          confidenceNote: String(dm.confidenceNote ?? ""),
          deletedAt: null,
        };
        await tx.decisionMaker.upsert({
          where: { id },
          create: {
            id,
            ...commonDm,
            createdAt: parseDateOrNow(dm.createdAt),
          },
          update: commonDm,
        });
      }

      // 7. JobSignals
      for (const job of jobSignals) {
        const id = String(job.id);
        const commonJob = {
          companyLeadId: String(job.companyLeadId),
          jobTitle: String(job.jobTitle),
          location: String(job.location ?? "India"),
          portalSource: String(job.portalSource ?? "LinkedIn"),
          jobUrl: String(job.jobUrl),
          urgencySignals: String(job.urgencySignals ?? ""),
          postedTimeframe: job.postedTimeframe
            ? String(job.postedTimeframe)
            : null,
          postedAt: parseDateOrNull(job.postedAt),
          salaryText: job.salaryText ? String(job.salaryText) : null,
          jobPosterName: job.jobPosterName ? String(job.jobPosterName) : null,
          jobPosterProfileUrl: job.jobPosterProfileUrl
            ? String(job.jobPosterProfileUrl)
            : null,
          deletedAt: null,
        };
        await tx.jobSignal.upsert({
          where: { id },
          create: {
            id,
            ...commonJob,
            discoveredAt: parseDateOrNow(job.discoveredAt),
          },
          update: commonJob,
        });
      }

      // 8. OutreachLogs
      for (const log of outreachLogs) {
        const id = String(log.id);
        await tx.outreachLog.upsert({
          where: { id },
          create: {
            id,
            companyLeadId: String(log.companyLeadId),
            recipientEmail: String(log.recipientEmail),
            stepNumber: Number(log.stepNumber ?? 1),
            subject: String(log.subject ?? ""),
            body: String(log.body ?? ""),
            status: String(log.status ?? "SENT"),
            errorMessage: log.errorMessage ? String(log.errorMessage) : null,
            sentByUserId: log.sentByUserId ? String(log.sentByUserId) : null,
            sentAt: parseDateOrNow(log.sentAt),
          },
          update: {
            status: String(log.status ?? "SENT"),
          },
        });
      }
    },
    { timeout: 60000 }
  );

  await recordAppLog({
    level: "WARN",
    source: "backup",
    message: `Restored R2 snapshot ${snapshotKey} (${companyLeads.length} companies, ${decisionMakers.length} contacts, ${jobSignals.length} jobs). Pre-restore safety snapshot: ${preRestore.key}.`,
    metadata: {
      snapshotKey,
      preRestoreSnapshotKey: preRestore.key,
      restoredCompanies: companyLeads.length,
      restoredDecisionMakers: decisionMakers.length,
      restoredJobSignals: jobSignals.length,
    },
  });

  return {
    restoredCompanies: companyLeads.length,
    restoredDecisionMakers: decisionMakers.length,
    restoredJobSignals: jobSignals.length,
    preRestoreSnapshotKey: preRestore.key,
  };
}
