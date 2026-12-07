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
