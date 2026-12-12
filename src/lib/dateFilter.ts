import { createHash } from "node:crypto";
import type { DateFilterType } from "@prisma/client";

export const DATE_FILTER_OPTIONS: Array<{
  value: DateFilterType;
  label: string;
  days: number | null;
}> = [
  { value: "PAST_24H", label: "Past 24 Hours", days: 1 },
  { value: "PAST_3D", label: "Past 3 Days", days: 3 },
  { value: "PAST_7D", label: "Past 7 Days", days: 7 },
  { value: "PAST_14D", label: "Past 14 Days", days: 14 },
  { value: "PAST_30D", label: "Past 30 Days", days: 30 },
  { value: "CUSTOM_RANGE", label: "Custom Date Range", days: null },
];

export interface DateWindow {
  startDate: Date;
  endDate: Date;
  daysBack: number;
}

/**
 * Resolves exact [startDate, endDate] window for Apify native filters and post-fetch filtering.
 */
export function resolveDateWindow(
  dateFilterType: DateFilterType,
  customStartDate?: string | Date | null,
  customEndDate?: string | Date | null
): DateWindow {
  const now = new Date();

  if (dateFilterType === "CUSTOM_RANGE" && customStartDate) {
    const start = new Date(customStartDate);
    start.setHours(0, 0, 0, 0);

    const end = customEndDate ? new Date(customEndDate) : new Date(now);
    end.setHours(23, 59, 59, 999);

    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      const diffDays = Math.max(
        1,
        Math.ceil((now.getTime() - start.getTime()) / (24 * 60 * 60 * 1000))
      );
      return { startDate: start, endDate: end, daysBack: diffDays };
    }
  }

  const daysMap: Record<DateFilterType, number> = {
    PAST_24H: 1,
    PAST_3D: 3,
    PAST_7D: 7,
    PAST_14D: 14,
    PAST_30D: 30,
    CUSTOM_RANGE: 7,
  };

  const daysBack = daysMap[dateFilterType] ?? 7;
  const startDate = new Date(now.getTime() - daysBack * 24 * 60 * 60 * 1000);
  // Allow a 15-minute upper buffer for rolling windows so jobs posted "just now"/"today"
  // while the Apify scraper is running are not rejected by endDate.
  const endDate = new Date(now.getTime() + 15 * 60 * 1000);
  return { startDate, endDate, daysBack };
}

function parseRelativeText(text: string): Date | null {
  const rel = text.toLowerCase().trim();
  if (!rel) return null;

  const now = Date.now();
  if (
    rel.includes("just now") ||
    rel.includes("few seconds") ||
    rel.includes("moments ago") ||
    rel.includes("today") ||
    rel === "new" ||
    rel === "fresh"
  ) {
    return new Date(now);
  }
  if (rel.includes("few minutes")) {
    return new Date(now - 5 * 60 * 1000);
  }
  if (rel.includes("few hours")) {
    return new Date(now - 3 * 60 * 60 * 1000);
  }
  if (rel.includes("yesterday") || /\ba\s+day\s+ago\b/.test(rel)) {
    return new Date(now - 24 * 60 * 60 * 1000);
  }
  if (/\ban?\s+hour\s+ago\b/.test(rel)) {
    return new Date(now - 60 * 60 * 1000);
  }
  if (/\ba\s+week\s+ago\b/.test(rel)) {
    return new Date(now - 7 * 24 * 60 * 60 * 1000);
  }
  if (/\ba\s+month\s+ago\b/.test(rel)) {
    return new Date(now - 30 * 24 * 60 * 60 * 1000);
  }

  const match = rel.match(
    /(\d+)\s*\+?\s*(minutes?|mins?|m\b|hours?|hrs?|h\b|days?|d\b|weeks?|wks?|w\b|months?|mos?|mo\b)/i
  );
  if (!match) return null;

  const qty = Number.parseInt(match[1], 10);
  const rawUnit = match[2].toLowerCase();
  if (Number.isNaN(qty)) return null;

  const unitMs =
    rawUnit.startsWith("min") || rawUnit === "m"
      ? 60 * 1000
      : rawUnit.startsWith("h")
      ? 60 * 60 * 1000
      : rawUnit.startsWith("d")
      ? 24 * 60 * 60 * 1000
      : rawUnit.startsWith("w")
      ? 7 * 24 * 60 * 60 * 1000
      : 30 * 24 * 60 * 60 * 1000; // month / mo

  return new Date(now - qty * unitMs);
}

/**
 * Parses absolute or relative posted date strings returned by job portals.
 */
export function parsePostedDate(
  rawDate?: string | number | null,
  relativeText?: string | null
): Date | null {
  if (typeof rawDate === "number" && Number.isFinite(rawDate)) {
    const ms = rawDate < 10_000_000_000 ? rawDate * 1000 : rawDate;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  if (typeof rawDate === "string" && rawDate.trim()) {
    const trimmed = rawDate.trim();
    // Try relative text first if it contains relative phrases so Date.parse doesn't misparse
    if (/(ago|today|yesterday|just now|\d+\s*\+?\s*[wdhm]\b)/i.test(trimmed)) {
      const relDate = parseRelativeText(trimmed);
      if (relDate) return relDate;
    }

    const direct = new Date(trimmed);
    if (!Number.isNaN(direct.getTime())) {
      // Date-only strings (e.g. "2026-12-09") parse to 00:00:00Z, which unfairly fails
      // rolling 24h checks later in the same/next day. Normalize date-only strings to end of day (capped at now).
      if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        const endOfDayMs = direct.getTime() + (23 * 60 * 60 + 59 * 60 + 59) * 1000;
        return new Date(Math.min(endOfDayMs, Date.now()));
      }
      return direct;
    }
  }

  if (relativeText && relativeText.trim()) {
    return parseRelativeText(relativeText);
  }

  return null;
}

/**
 * Builds a +N day grace buffer window extending startDate backward (default +3 days)
 * so valid non-duplicate companies scraped from Apify are not wasted.
 */
export function resolveGraceDateWindow(
  window: DateWindow,
  graceDays = 3
): DateWindow {
  const extraMs = Math.max(0, graceDays) * 24 * 60 * 60 * 1000;
  return {
    startDate: new Date(window.startDate.getTime() - extraMs),
    endDate: window.endDate,
    daysBack: window.daysBack + graceDays,
  };
}

/**
 * Strict post-fetch date boundary guard.
 * Rejects undated records by default so stale/promoted listings without parseable dates
 * never bypass narrow windows such as PAST_24H.
 */
export function isWithinDateWindow(
  postedAt: Date | null,
  window: DateWindow,
  options?: { allowUnknownDate?: boolean }
): boolean {
  if (!postedAt) {
    return Boolean(options?.allowUnknownDate);
  }
  const ts = postedAt.getTime();
  return ts >= window.startDate.getTime() && ts <= window.endDate.getTime();
}

/**
 * Computes a deterministic hash for 6-hour duplicate search caching.
 */
export function computeQueryHash(params: {
  industryDomain?: string;
  targetRoles: string[];
  locations: string[];
  portals: string[];
  companySizeTiers?: string[];
  excludeConsultancies: boolean;
  dateFilterType: DateFilterType;
  customStartDate?: string | null;
  customEndDate?: string | null;
  jobsPerPortal: number;
}): string {
  const normalized = {
    industryDomain: (params.industryDomain ?? "IT & Software").toLowerCase().trim(),
    roles: [...params.targetRoles].map((s) => s.toLowerCase().trim()).sort(),
    locations: [...params.locations].map((s) => s.toLowerCase().trim()).sort(),
    portals: [...params.portals].map((s) => s.toLowerCase().trim()).sort(),
    companySizeTiers: [...(params.companySizeTiers ?? ["MICRO", "SMALL", "MEDIUM", "MID_LARGE"])]
      .map((s) => s.toUpperCase().trim())
      .sort(),
    excludeConsultancies: params.excludeConsultancies,
    dateFilterType: params.dateFilterType,
    customStartDate: params.customStartDate ?? null,
    customEndDate: params.customEndDate ?? null,
    jobsPerPortal: params.jobsPerPortal,
  };

  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}
