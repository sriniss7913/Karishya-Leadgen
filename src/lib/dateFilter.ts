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
  return { startDate, endDate: now, daysBack };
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
    const direct = new Date(rawDate.trim());
    if (!Number.isNaN(direct.getTime())) {
      return direct;
    }
  }

  const rel = (relativeText || (typeof rawDate === "string" ? rawDate : "")).toLowerCase().trim();
  if (!rel) return null;

  const now = Date.now();
  if (rel.includes("just now") || rel.includes("few seconds") || rel.includes("today")) {
    return new Date(now);
  }
  if (rel.includes("yesterday")) {
    return new Date(now - 24 * 60 * 60 * 1000);
  }

  const match = rel.match(/(\d+)\s*\+?\s*(minute|min|hour|hr|day|week|month)/i);
  if (!match) return null;

  const qty = Number.parseInt(match[1], 10);
  const unit = match[2].toLowerCase();
  if (Number.isNaN(qty)) return null;

  const unitMs: Record<string, number> = {
    minute: 60 * 1000,
    min: 60 * 1000,
    hour: 60 * 60 * 1000,
    hr: 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    month: 30 * 24 * 60 * 60 * 1000,
  };

  return new Date(now - qty * (unitMs[unit] ?? 24 * 60 * 60 * 1000));
}

/**
 * Post-fetch date boundary guard.
 */
export function isWithinDateWindow(
  postedAt: Date | null,
  window: DateWindow
): boolean {
  if (!postedAt) return true;
  const ts = postedAt.getTime();
  return ts >= window.startDate.getTime() && ts <= window.endDate.getTime();
}

/**
 * Computes a deterministic hash for 6-hour duplicate search caching.
 */
export function computeQueryHash(params: {
  targetRoles: string[];
  locations: string[];
  portals: string[];
  excludeConsultancies: boolean;
  dateFilterType: DateFilterType;
  customStartDate?: string | null;
  customEndDate?: string | null;
  jobsPerPortal: number;
}): string {
  const normalized = {
    roles: [...params.targetRoles].map((s) => s.toLowerCase().trim()).sort(),
    locations: [...params.locations].map((s) => s.toLowerCase().trim()).sort(),
    portals: [...params.portals].map((s) => s.toLowerCase().trim()).sort(),
    excludeConsultancies: params.excludeConsultancies,
    dateFilterType: params.dateFilterType,
    customStartDate: params.customStartDate ?? null,
    customEndDate: params.customEndDate ?? null,
    jobsPerPortal: params.jobsPerPortal,
  };

  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}
