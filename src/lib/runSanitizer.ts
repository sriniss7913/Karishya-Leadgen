import type { SearchRun } from "@prisma/client";

export const GENERIC_STAGE_LABELS = {
  INITIALIZING: "Initializing search...",
  SCRAPING: "Scraping job portals...",
  FILTERING: "Filtering & deduplicating...",
  TIER1: "Tier-1 contact lookup...",
  TIER2: "Tier-2 deep search...",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  FAILED: "Failed",
} as const;

export const USER_PROGRESS_STEPS = [
  { label: GENERIC_STAGE_LABELS.INITIALIZING, percent: 10 },
  { label: GENERIC_STAGE_LABELS.SCRAPING, percent: 30 },
  { label: GENERIC_STAGE_LABELS.FILTERING, percent: 50 },
  { label: GENERIC_STAGE_LABELS.TIER1, percent: 70 },
  { label: GENERIC_STAGE_LABELS.TIER2, percent: 90 },
  { label: GENERIC_STAGE_LABELS.COMPLETED, percent: 100 },
] as const;

export function isAdminRole(role?: string | null): boolean {
  return String(role ?? "").trim().toLowerCase() === "admin";
}

export function resolveGenericStage(run: {
  status: string;
  progressPercent: number;
  currentStage?: string | null;
}): string {
  if (run.status === "CANCELLED") return GENERIC_STAGE_LABELS.CANCELLED;
  if (run.status === "COMPLETED") return GENERIC_STAGE_LABELS.COMPLETED;
  if (run.status === "FAILED") return GENERIC_STAGE_LABELS.FAILED;

  if (run.currentStage && run.currentStage.trim()) {
    return run.currentStage.trim();
  }

  switch (run.status) {
    case "QUEUED":
      return GENERIC_STAGE_LABELS.INITIALIZING;
    case "SCRAPING_PORTALS":
      return GENERIC_STAGE_LABELS.SCRAPING;
    case "AI_FILTERING":
      return GENERIC_STAGE_LABELS.FILTERING;
    case "ENRICHING_CONTACTS":
      return run.progressPercent >= 70
        ? GENERIC_STAGE_LABELS.TIER2
        : GENERIC_STAGE_LABELS.TIER1;
    default:
      return GENERIC_STAGE_LABELS.INITIALIZING;
  }
}

export function sanitizeSearchRunForUser<
  T extends Partial<SearchRun> & {
    id: string;
    status: string;
    progressPercent: number;
    companiesUpserted?: number;
    companiesEnriched?: number;
    jobsFound?: number;
    consultanciesFiltered?: number;
    currentStage?: string | null;
    statusMessage?: string;
    runLogs?: unknown;
    warnings?: string[];
    errorMessage?: string | null;
    maxChargeUsd?: number;
    s3ArchiveKey?: string | null;
    totalCostUsd?: number;
    totalTokens?: number;
  }
>(run: T, userRole?: string | null) {
  const currentStage = resolveGenericStage(run);

  if (isAdminRole(userRole)) {
    return {
      ...run,
      currentStage,
    };
  }

  let genericMessage: string = currentStage;
  if (run.status === "COMPLETED") {
    genericMessage = `Completed (${run.companiesUpserted ?? 0} new companies added, ${
      run.companiesEnriched ?? 0
    } enriched).`;
  } else if (run.status === "CANCELLED") {
    genericMessage = "Search run cancelled.";
  } else if (run.status === "FAILED") {
    genericMessage = "Search run encountered an error.";
  }

  // Strip all internal provider telemetry, raw runLogs, warnings, and cost figures for non-admin users
  const {
    runLogs: _omitLogs,
    warnings: _omitWarnings,
    errorMessage: _omitErr,
    maxChargeUsd: _omitCharge,
    s3ArchiveKey: _omitS3,
    totalCostUsd: _omitCost,
    totalTokens: _omitTokens,
    ...safeRest
  } = run;

  return {
    ...safeRest,
    currentStage,
    statusMessage: genericMessage,
    warnings: [] as string[],
    errorMessage: null,
  };
}
