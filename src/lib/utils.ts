export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

export function formatRelativeDate(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return "Never";
  const date = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return "Unknown";

  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return "Just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export const PORTAL_OPTIONS = ["LinkedIn", "Naukri", "Shine", "Indeed"] as const;
export type PortalName = (typeof PORTAL_OPTIONS)[number];

export const STATUS_OPTIONS = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "CONVERTED_TO_CLIENT",
  "REJECTED",
] as const;
export type LeadStatusType = (typeof STATUS_OPTIONS)[number];

export const GEMINI_FLASH_MODELS = [
  {
    id: "gemini-3.5-flash",
    label: "Gemini 3.5 Flash (Default)",
  },
  {
    id: "gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
  },
  {
    id: "gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
  },
  {
    id: "gemini-3.8-flash-lite",
    label: "Gemini 3.8 Flash-Lite",
  },
] as const;

export type GeminiFlashModelId = (typeof GEMINI_FLASH_MODELS)[number]["id"];
export const DEFAULT_GEMINI_MODEL: GeminiFlashModelId = "gemini-3.5-flash";

export function isSupportedGeminiModel(input?: string | null): input is GeminiFlashModelId {
  return GEMINI_FLASH_MODELS.some((m) => m.id === input);
}

export function resolveGeminiModel(input?: string | null): GeminiFlashModelId {
  const matched = GEMINI_FLASH_MODELS.find((m) => m.id === input);
  return matched ? matched.id : DEFAULT_GEMINI_MODEL;
}

export const USD_TO_INR_RATE = (() => {
  const raw = Number(process.env.NEXT_PUBLIC_USD_TO_INR || 85);
  return Number.isFinite(raw) && raw > 0 ? raw : 85;
})();

export function formatInrAmount(
  inrAmount: number,
  options?: { minimumFractionDigits?: number; maximumFractionDigits?: number }
): string {
  const safe = Number.isFinite(inrAmount) ? inrAmount : 0;
  return `₹${safe.toLocaleString("en-IN", {
    minimumFractionDigits: options?.minimumFractionDigits ?? 2,
    maximumFractionDigits: options?.maximumFractionDigits ?? 2,
  })}`;
}

export function formatInrFromUsd(
  usdAmount: number,
  options?: { minimumFractionDigits?: number; maximumFractionDigits?: number }
): string {
  const safeUsd = Number.isFinite(usdAmount) ? usdAmount : 0;
  return formatInrAmount(safeUsd * USD_TO_INR_RATE, options);
}

export function formatPostedShortDate(
  isoOrDate: string | Date | null | undefined
): string {
  if (!isoOrDate) return "Unknown";
  const date = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return "Unknown";

  const shortDate = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfTarget = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (diffDays <= 0) return `Today · ${shortDate}`;
  if (diffDays === 1) return `1d ago · ${shortDate}`;
  if (diffDays < 30) return `${diffDays}d ago · ${shortDate}`;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatLeadPostedCell(
  postedAt: string | Date | null | undefined,
  postedTimeframe?: string | null
): { text: string; isBuffer: boolean } {
  const isBuffer = Boolean(
    postedTimeframe && /\+3d buffer|\+1[–-]3d buffer/i.test(postedTimeframe)
  );
  const cleanedFrame = postedTimeframe
    ? postedTimeframe.replace(/\s*·?\s*\+(?:1[–-])?3d buffer/gi, "").trim()
    : "";

  if (!postedAt) {
    return {
      text: cleanedFrame || "Recent (24h)",
      isBuffer,
    };
  }

  const date = typeof postedAt === "string" ? new Date(postedAt) : postedAt;
  if (Number.isNaN(date.getTime())) {
    return {
      text: cleanedFrame || "Recent (24h)",
      isBuffer,
    };
  }

  const shortFullDate = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfTarget = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);

  let relLabel = `${diffDays}d ago`;
  if (diffDays <= 0) {
    const diffHours = Math.max(
      0,
      Math.floor((now.getTime() - date.getTime()) / 3_600_000)
    );
    relLabel = diffHours > 0 && diffHours < 24 ? `${diffHours}h ago` : "Today";
  }

  return {
    text: `${shortFullDate} (${relLabel})`,
    isBuffer,
  };
}

export function formatScrapedDateTime(
  isoOrDate: string | Date | null | undefined
): string {
  if (!isoOrDate) return "—";
  const date = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}
