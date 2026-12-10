import { prisma } from "@/lib/prisma";

export type RunLogLevel = "INFO" | "WARN" | "ERROR" | "SUCCESS";
export type RunLogSource =
  | "APIFY"
  | "NORMALIZER"
  | "FILTER"
  | "WEBSITE_MX"
  | "GEMINI_SEARCH"
  | "DB_SAVE";

export interface RunLogEntry {
  timestamp: string;
  level: RunLogLevel;
  source: RunLogSource;
  message: string;
  meta?: Record<string, unknown>;
}

const MAX_RUN_LOGS_PER_RUN = 500;

/**
 * Atomically appends a structured log entry into SearchRun.runLogs (capped at 500 entries)
 * and mirrors to server stdout/stderr so Docker/Coolify logs and UI stay 100% synced.
 */
export async function appendRunLog(
  searchRunId: string | null | undefined,
  entry: Omit<RunLogEntry, "timestamp"> & { timestamp?: string }
): Promise<void> {
  const payload: RunLogEntry = {
    timestamp: entry.timestamp ?? new Date().toISOString(),
    level: entry.level,
    source: entry.source,
    message: entry.message,
    ...(entry.meta ? { meta: entry.meta } : {}),
  };

  const prefix = `[Run ${searchRunId ? searchRunId.slice(0, 8) : "manual"}] [${payload.level}] [${payload.source}]`;
  if (payload.level === "ERROR") {
    console.error(`${prefix} ${payload.message}`, payload.meta ?? "");
  } else {
    console.log(`${prefix} ${payload.message}`);
  }

  if (!searchRunId) return;

  try {
    const arrJson = JSON.stringify([payload]);
    await prisma.$executeRawUnsafe(
      `
      UPDATE "SearchRun"
      SET "run_logs" = (
        CASE
          WHEN jsonb_array_length(COALESCE("run_logs", '[]'::jsonb) || $1::jsonb) > ${MAX_RUN_LOGS_PER_RUN} THEN (
            SELECT COALESCE(jsonb_agg(elem ORDER BY ord), '[]'::jsonb)
            FROM jsonb_array_elements(COALESCE("run_logs", '[]'::jsonb) || $1::jsonb) WITH ORDINALITY AS t(elem, ord)
            WHERE ord > (jsonb_array_length(COALESCE("run_logs", '[]'::jsonb) || $1::jsonb) - ${MAX_RUN_LOGS_PER_RUN})
          )
          ELSE COALESCE("run_logs", '[]'::jsonb) || $1::jsonb
        END
      )
      WHERE "id" = $2::uuid
      `,
      arrJson,
      searchRunId
    );
  } catch (err) {
    console.warn(
      "[runLogger] Failed to persist runLog entry:",
      err instanceof Error ? err.message : String(err)
    );
  }
}
