import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gzipSync } from "node:zlib";
import cron, { type ScheduledTask } from "node-cron";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { uploadBufferToS3 } from "@/services/s3StorageService";

const execFileAsync = promisify(execFile);

const globalForBackupCron = globalThis as unknown as {
  karishyaBackupCronTask?: ScheduledTask;
  karishyaBackupRunning?: boolean;
};

export interface DbBackupResult {
  ok: boolean;
  key: string;
  url: string | null;
  format: "sql.gz" | "json.gz";
  sizeBytes: number;
  skipped: boolean;
  error?: string;
}

async function generateCompressedDatabaseDump(): Promise<{
  buffer: Buffer;
  format: "sql.gz" | "json.gz";
}> {
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (dbUrl) {
    try {
      const { stdout } = await execFileAsync(
        "pg_dump",
        ["--no-owner", "--no-privileges", dbUrl],
        {
          maxBuffer: 64 * 1024 * 1024,
          timeout: 120_000,
        }
      );
      if (stdout && stdout.length > 0) {
        return {
          buffer: gzipSync(Buffer.from(stdout, "utf8")),
          format: "sql.gz",
        };
      }
    } catch {
      // pg_dump not installed or unreachable; fall back cleanly to Prisma JSON snapshot
    }
  }

  const [
    companyLeads,
    jobSignals,
    decisionMakers,
    searchCampaigns,
    searchRuns,
    users,
    systemSettings,
    activityLogs,
  ] = await Promise.all([
    prisma.companyLead.findMany(),
    prisma.jobSignal.findMany(),
    prisma.decisionMaker.findMany(),
    prisma.searchCampaign.findMany(),
    prisma.searchRun.findMany(),
    prisma.user.findMany({
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        isApproved: true,
        isActive: true,
        dailyApiLimit: true,
        apiCallsToday: true,
        apiUsageResetDate: true,
        createdAt: true,
      },
    }),
    prisma.systemSetting.findMany(),
    prisma.activityLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 2000,
    }),
  ]);

  const snapshot = {
    exportedAt: new Date().toISOString(),
    source: "prisma-json-snapshot",
    counts: {
      companyLeads: companyLeads.length,
      jobSignals: jobSignals.length,
      decisionMakers: decisionMakers.length,
      searchCampaigns: searchCampaigns.length,
      searchRuns: searchRuns.length,
      users: users.length,
    },
    data: {
      companyLeads,
      jobSignals,
      decisionMakers,
      searchCampaigns,
      searchRuns,
      users,
      systemSettings,
      activityLogs,
    },
  };

  return {
    buffer: gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8")),
    format: "json.gz",
  };
}

/**
 * Generates a gzip-compressed PostgreSQL backup (via pg_dump or Prisma JSON snapshot fallback)
 * and uploads it to S3 at backups/db/karishya-leads-YYYY-MM-DD.<ext>.
 */
export async function runDatabaseBackupToS3(params?: {
  triggeredBy?: string;
  userId?: string;
}): Promise<DbBackupResult> {
  if (globalForBackupCron.karishyaBackupRunning) {
    return {
      ok: false,
      key: "",
      url: null,
      format: "json.gz",
      sizeBytes: 0,
      skipped: true,
      error: "A database backup job is already in progress.",
    };
  }

  globalForBackupCron.karishyaBackupRunning = true;
  const dateStamp = new Date().toISOString().slice(0, 10);

  try {
    const { buffer, format } = await generateCompressedDatabaseDump();
    const key = `backups/db/karishya-leads-${dateStamp}.${format}`;
    const uploaded = await uploadBufferToS3({
      key,
      body: buffer,
      contentType: "application/gzip",
    });

    await Promise.all([
      recordAppLog({
        level: uploaded.skipped ? "WARN" : "INFO",
        source: "backup",
        message: uploaded.skipped
          ? `DB backup generated (${format}, ${buffer.length} bytes) but S3 is not configured; upload skipped.`
          : `PostgreSQL backup uploaded to S3 (${key}, ${buffer.length} bytes).`,
        metadata: {
          key,
          format,
          sizeBytes: buffer.length,
          triggeredBy: params?.triggeredBy ?? "cron",
          skipped: uploaded.skipped,
        },
      }),
      params?.userId
        ? recordActivityLog({
            userId: params.userId,
            action: "DB_BACKUP_S3",
            details: `${params.triggeredBy ?? "Admin"} triggered PostgreSQL backup to S3 (${key}, ${buffer.length} bytes, skipped=${uploaded.skipped}).`,
            metadata: { key, format, sizeBytes: buffer.length, skipped: uploaded.skipped },
          })
        : Promise.resolve(),
    ]);

    return {
      ok: !uploaded.skipped,
      key: uploaded.key,
      url: uploaded.url,
      format,
      sizeBytes: buffer.length,
      skipped: uploaded.skipped,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordAppLog({
      level: "ERROR",
      source: "backup",
      message: `PostgreSQL S3 backup failed: ${msg}`,
      metadata: { triggeredBy: params?.triggeredBy ?? "cron" },
    });
    return {
      ok: false,
      key: `backups/db/karishya-leads-${dateStamp}.json.gz`,
      url: null,
      format: "json.gz",
      sizeBytes: 0,
      skipped: false,
      error: msg,
    };
  } finally {
    globalForBackupCron.karishyaBackupRunning = false;
  }
}

/**
 * Registers daily automated PostgreSQL -> S3 backup at 02:00 AM IST.
 */
export function startDbBackupCronScheduler(): void {
  if (globalForBackupCron.karishyaBackupCronTask) {
    return;
  }

  globalForBackupCron.karishyaBackupCronTask = cron.schedule(
    "0 2 * * *",
    () => {
      void runDatabaseBackupToS3({ triggeredBy: "cron:02:00-IST" });
    },
    { timezone: "Asia/Kolkata" }
  );

  console.log("[BackupCron] Daily PostgreSQL S3 backup registered (0 2 * * * IST).");
}
