import { ApifyClient } from "apify-client";
import type { DateFilterType } from "@prisma/client";
import {
  isWithinDateWindow,
  parsePostedDate,
  resolveDateWindow,
  resolveGraceDateWindow,
  type DateWindow,
} from "@/lib/dateFilter";
import {
  buildPortalQueries,
  type PortalQueryPlan,
} from "@/config/domainRoleExpansions";
import {
  isValidDirectLinkedInProfileUrl,
  normalizeIndianPhone,
} from "@/lib/normalize";
import { isCompanyAllowedBySizeTiers } from "@/lib/companySizeTiers";
import {
  DEFAULT_PIPELINE_CONFIG,
  getProviderApiKeys,
  type PerActorRawLimitMap,
} from "@/lib/settings";
import { PORTAL_OPTIONS, formatInrFromUsd } from "@/lib/utils";
import { recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { resolveCanonicalDomain } from "@/lib/industryDomains";
import { RunCancelledError, throwIfRunCancelled } from "@/lib/cancellation";
import { appendRunLog } from "@/services/runLogger";

async function runActorCancellable(
  client: ApifyClient,
  actorId: string,
  input: Record<string, unknown>,
  options: { maxTotalChargeUsd: number; timeoutSecs: number },
  searchRunId?: string,
  signal?: AbortSignal
) {
  if (searchRunId) {
    await throwIfRunCancelled(searchRunId, signal);
  } else if (signal?.aborted) {
    throw new RunCancelledError("Cancelled by user");
  }

  const started = await client.actor(actorId).start(input, {
    maxTotalChargeUsd: options.maxTotalChargeUsd,
    timeout: options.timeoutSecs,
  });

  const deadline = Date.now() + (options.timeoutSecs + 15) * 1000;
  let current = started;

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      await client.run(started.id).abort().catch(() => undefined);
      throw new RunCancelledError("Cancelled by user");
    }
    if (searchRunId) {
      try {
        await throwIfRunCancelled(searchRunId, signal);
      } catch (cancelErr) {
        await client.run(started.id).abort().catch(() => undefined);
        throw cancelErr;
      }
    }

    current = await client.run(started.id).waitForFinish({ waitSecs: 4 });
    if (
      current.status !== "READY" &&
      current.status !== "RUNNING"
    ) {
      return current;
    }
  }

  return current;
}

const MAX_OVERSAMPLED_JOBS_FOR_QUALIFICATION = 600;

export interface ApifyJobItem {
  companyName: string;
  companyWebsite?: string | null;
  companyLinkedinUrl?: string | null;
  jobTitle: string;
  location: string;
  portalSource: string;
  jobUrl: string;
  descriptionSnippet?: string;
  urgencySignals: string;
  postedTimeframe: string | null;
  postedAt: Date | null;
  isGraceBuffered?: boolean;
  salaryText: string | null;
  jobPosterName: string | null;
  jobPosterProfileUrl: string | null;
  posterEmail?: string | null;
  posterPhone?: string | null;
  rawCompanySize?: string | null;
  rawEmployeeCount?: number | null;
}

export interface ApifyExtractionParams {
  industryDomain?: string;
  targetRoles: string[];
  locations: string[];
  portals: string[];
  dateFilterType: DateFilterType;
  customStartDate?: Date | string | null;
  customEndDate?: Date | string | null;
  jobsPerPortal?: number;
  maxChargeUsd?: number;
  searchRunId?: string;
  excludeRoles?: string[];
  roundNumber?: number;
  companySizeTiers?: string[];
  perActorRawLimit?: PerActorRawLimitMap;
  signal?: AbortSignal;
}

export interface ApifyExtractionResult {
  jobs: ApifyJobItem[];
  rawDatasets: Array<{ portal: string; items: unknown[] }>;
  warnings: string[];
  skippedDueToMissingToken: boolean;
  rawScrapedCount: number;
  validNormalizedCount: number;
  filteredOutByDate: number;
  graceBufferedCount: number;
  filteredOutByRole: number;
  totalCostUsd: number;
  sampledRoles: string[];
  remainingRolesCount: number;
  usedExplicitRoles: boolean;
}

const DEFAULT_ACTORS = {
  LinkedIn:
    process.env.APIFY_LINKEDIN_ACTOR?.trim() || "curious_coder/linkedin-jobs-scraper",
  Indeed: process.env.APIFY_INDEED_ACTOR?.trim() || "misceres/indeed-scraper",
  Naukri:
    process.env.APIFY_NAUKRI_ACTOR?.trim() || "epicscrapers/naukri-scraper",
  Shine:
    process.env.APIFY_SHINE_ACTOR?.trim() || "dp862/india-jobs-suite",
};

function mapLinkedInFpr(dateFilterType: DateFilterType, daysBack: number): string {
  switch (dateFilterType) {
    case "PAST_24H":
      return "r86400";
    case "PAST_3D":
      return "r259200";
    case "PAST_7D":
      return "r604800";
    case "PAST_14D":
      return "r1209600";
    case "PAST_30D":
      return "r2592000";
    case "CUSTOM_RANGE":
      if (daysBack <= 1) return "r86400";
      if (daysBack <= 7) return "r604800";
      return "r2592000";
  }
}

function mapIndeedFromAge(dateFilterType: DateFilterType, daysBack: number): number {
  switch (dateFilterType) {
    case "PAST_24H":
      return 1;
    case "PAST_3D":
      return 3;
    case "PAST_7D":
      return 7;
    case "PAST_14D":
      return 14;
    case "PAST_30D":
      return 30;
    case "CUSTOM_RANGE":
      if (daysBack <= 1) return 1;
      if (daysBack <= 3) return 3;
      if (daysBack <= 7) return 7;
      if (daysBack <= 14) return 14;
      return 30;
  }
}

function mapNaukriShineAge(dateFilterType: DateFilterType, daysBack: number): number {
  switch (dateFilterType) {
    case "PAST_24H":
      return 1;
    case "PAST_3D":
      return 3;
    case "PAST_7D":
      return 7;
    case "PAST_14D":
      return 15;
    case "PAST_30D":
      return 30;
    case "CUSTOM_RANGE":
      if (daysBack <= 1) return 1;
      if (daysBack <= 3) return 3;
      if (daysBack <= 7) return 7;
      if (daysBack <= 15) return 15;
      return 30;
  }
}

function extractUrgencyText(raw: Record<string, unknown>): string {
  const hay = [
    raw.urgency,
    raw.jobType,
    raw.employmentType,
    raw.title,
    raw.jobTitle,
    raw.description,
    raw.descriptionText,
    raw.snippet,
  ]
    .filter((v) => typeof v === "string")
    .join(" ");

  const cues: string[] = [];
  if (/immediate\s*join/i.test(hay)) cues.push("Immediate joiner");
  if (/walk-?\s*in/i.test(hay)) cues.push("Walk-in");
  if (/urgent/i.test(hay)) cues.push("Urgent");
  if (/multiple\s*(openings|positions|hiring)/i.test(hay)) cues.push("Multiple openings");
  if (/asap/i.test(hay)) cues.push("ASAP");
  return cues.join(", ");
}

function pickStr(obj: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const val = obj[k];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function extractNaukriPlaceholder(
  placeholders: unknown,
  targetType: string
): string | null {
  if (!Array.isArray(placeholders)) return null;
  for (const entry of placeholders) {
    if (
      entry &&
      typeof entry === "object" &&
      (entry as { type?: unknown }).type === targetType &&
      typeof (entry as { label?: unknown }).label === "string"
    ) {
      const label = ((entry as { label: string }).label).trim();
      if (label) return label;
    }
  }
  return null;
}

export function normalizeApifyRecord(
  raw: Record<string, unknown>,
  portal: string,
  fallbackLocation: string
): ApifyJobItem | null {
  const companyName = pickStr(
    raw,
    "companyName",
    "company",
    "hiringOrganization",
    "employerName",
    "organizationName"
  );
  const jobTitle = pickStr(raw, "title", "jobTitle", "positionName", "role");

  let jobUrl: string | null = null;
  const jdUrlRaw = typeof raw.jdURL === "string" ? raw.jdURL.trim() : "";
  if (jdUrlRaw) {
    jobUrl = jdUrlRaw.startsWith("http")
      ? jdUrlRaw
      : `https://www.naukri.com${jdUrlRaw.startsWith("/") ? "" : "/"}${jdUrlRaw}`;
  } else {
    jobUrl = pickStr(raw, "jobUrl", "url", "link", "applyUrl", "jobLink");
  }

  if (!companyName || !jobTitle || !jobUrl) return null;

  const placeholderLoc = extractNaukriPlaceholder(raw.placeholders, "location");
  const location =
    pickStr(raw, "location", "formattedLocation", "city", "jobLocation") ||
    placeholderLoc ||
    fallbackLocation;

  // Prefer createdDate (Naukri epoch ms) when present, then generic date timestamps
  const rawDateVal =
    (raw.createdDate as string | number | undefined) ??
    (raw.postedAt as string | number | undefined) ??
    (raw.publishedAt as string | number | undefined) ??
    (raw.datePosted as string | number | undefined) ??
    (raw.createdAt as string | number | undefined) ??
    (raw.listedAt as string | number | undefined) ??
    (raw.postedDate as string | number | undefined) ??
    (raw.postDate as string | number | undefined) ??
    (raw.publishedDate as string | number | undefined) ??
    (raw.date_posted as string | number | undefined) ??
    (raw.posted_at as string | number | undefined) ??
    (raw.timestamp as string | number | undefined) ??
    null;

  const postedTimeframe = pickStr(
    raw,
    "footerPlaceholderLabel",
    "postedTime",
    "timeAgo",
    "postTime",
    "posted_time",
    "postedAgo",
    "postedTimeAgo",
    "relativeTime",
    "timePosted",
    "postedOn",
    "posted",
    "freshness",
    "jobAge",
    "age",
    "dateText",
    "date",
    "footerText"
  );

  const postedAt = parsePostedDate(rawDateVal, postedTimeframe);

  const salaryText =
    pickStr(raw, "salary", "salaryText", "compensation", "ctc") ||
    extractNaukriPlaceholder(raw.placeholders, "salary");

  const venueObj =
    raw.venue && typeof raw.venue === "object"
      ? (raw.venue as Record<string, unknown>)
      : null;

  const jobPosterName =
    pickStr(
      raw,
      "contactName",
      "posterFullName",
      "jobPosterName",
      "posterName",
      "recruiterName",
      "hiringManagerName"
    ) ||
    (venueObj ? pickStr(venueObj, "contactName", "name") : null);

  const jobPosterProfileUrl = isValidDirectLinkedInProfileUrl(
    pickStr(
      raw,
      "posterProfileUrl",
      "jobPosterProfileUrl",
      "recruiterProfileUrl",
      "hiringManagerUrl"
    )
  );

  const rawCompanySize = pickStr(
    raw,
    "companySize",
    "companyEmployees",
    "employees",
    "size"
  );
  const rawEmployeeCount =
    typeof raw.companyEmployeesCount === "number"
      ? raw.companyEmployeesCount
      : typeof raw.employeesCount === "number"
      ? raw.employeesCount
      : typeof raw.employeeCount === "number"
      ? raw.employeeCount
      : null;

  const companyWebsite = pickStr(raw, "companyWebsite", "companyUrl", "website");
  const companyLinkedinUrl = pickStr(
    raw,
    "companyLinkedinUrl",
    "companyProfileUrl",
    "linkedinCompanyUrl"
  );

  const skillsText = Array.isArray(raw.tagsAndSkills)
    ? raw.tagsAndSkills
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .join(", ")
    : typeof raw.tagsAndSkills === "string"
    ? raw.tagsAndSkills.trim()
    : "";

  const baseDesc =
    pickStr(raw, "jobDescription", "descriptionText", "description", "snippet") ||
    "";
  const desc = [baseDesc, skillsText ? `Skills: ${skillsText}` : ""]
    .filter(Boolean)
    .join(" | ");

  let posterEmail = pickStr(
    raw,
    "recruiterEmail",
    "contactEmail",
    "hrEmail",
    "posterEmail",
    "email"
  );
  if (!posterEmail && desc) {
    const emailMatch = desc.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch && !/noreply|no-reply|example\.com/i.test(emailMatch[0])) {
      posterEmail = emailMatch[0].toLowerCase();
    }
  }

  let posterPhone =
    pickStr(
      raw,
      "contactPhone",
      "recruiterPhone",
      "hrPhone",
      "whatsapp",
      "whatsappNumber",
      "phone",
      "phoneNumber"
    ) ||
    (venueObj ? pickStr(venueObj, "contactPhone", "phone", "mobile") : null);

  if (!posterPhone && desc) {
    const phoneMatch = desc.match(/(?:\+91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}/);
    if (phoneMatch) {
      posterPhone = phoneMatch[0].trim();
    }
  }
  const validPosterPhone = normalizeIndianPhone(posterPhone);

  return {
    companyName,
    companyWebsite,
    companyLinkedinUrl,
    jobTitle,
    location,
    portalSource: portal,
    jobUrl,
    descriptionSnippet: desc ? desc.slice(0, 500) : undefined,
    urgencySignals: extractUrgencyText(raw),
    postedTimeframe:
      postedTimeframe ?? (postedAt ? postedAt.toISOString().slice(0, 10) : null),
    postedAt,
    salaryText,
    jobPosterName,
    jobPosterProfileUrl,
    posterEmail: posterEmail ? posterEmail.toLowerCase() : null,
    posterPhone: validPosterPhone ? validPosterPhone.formatted : null,
    rawCompanySize,
    rawEmployeeCount,
  };
}

function extractCustomRoleTerms(
  targetRoles: string[],
  domain: string
): string[] {
  return targetRoles
    .map((r) => r.trim())
    .filter((r) => Boolean(r) && r.toLowerCase() !== domain.toLowerCase());
}

function matchesRoleKeywords(
  jobTitle: string,
  descriptionSnippet: string | undefined,
  customRoleTerms: string[]
): boolean {
  if (customRoleTerms.length === 0) return true;
  const hay = `${jobTitle} ${descriptionSnippet ?? ""}`.toLowerCase();
  return customRoleTerms.some((term) => {
    const clean = term.toLowerCase().trim();
    if (!clean) return false;
    if (hay.includes(clean)) return true;
    // Match when all meaningful words (>=2 chars) of multi-word role appear in title/snippet
    const tokens = clean.split(/\s+/).filter((w) => w.length >= 2);
    return tokens.length > 0 && tokens.every((t) => hay.includes(t));
  });
}

function buildActorInputForPortal(
  portal: string,
  params: ApifyExtractionParams,
  window: DateWindow,
  queryPlan: PortalQueryPlan,
  actorLimits: PerActorRawLimitMap
): { actorId: string; input: Record<string, unknown>; readLimit: number } {
  const cappedLocations = (
    params.locations.length > 0 ? params.locations : ["India"]
  ).slice(0, 3);
  const primaryLocation = cappedLocations[0] || "India";

  if (portal === "LinkedIn") {
    const fTpr = mapLinkedInFpr(params.dateFilterType, window.daysBack);
    const queries = queryPlan.linkedinBooleanQueries.slice(0, 2);
    const urls = queries.map((booleanQuery, idx) => {
      const loc = cappedLocations[idx % cappedLocations.length];
      return `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(
        booleanQuery
      )}&location=${encodeURIComponent(loc)}&f_TPR=${fTpr}`;
    });
    const perUrlLimit = Math.max(
      1,
      Math.ceil(actorLimits.linkedin / Math.max(1, urls.length))
    );
    // Explicitly omit proxy/proxyConfiguration and set scrapeCompany: false
    return {
      actorId: DEFAULT_ACTORS.LinkedIn,
      readLimit: actorLimits.linkedin,
      input: {
        urls,
        limitPerSource: perUrlLimit,
        scrapeCompany: false,
      },
    };
  }

  if (portal === "Indeed") {
    const fromAge = mapIndeedFromAge(params.dateFilterType, window.daysBack);
    const indeedRoles = queryPlan.individualRoles.slice(0, 4);
    const startUrls = indeedRoles.map((role, idx) => ({
      url: `https://in.indeed.com/jobs?q=${encodeURIComponent(
        role
      )}&l=${encodeURIComponent(
        cappedLocations[idx % cappedLocations.length]
      )}&fromage=${fromAge}&sort=date`,
    }));
    const perSearchLimit = Math.max(
      1,
      Math.ceil(actorLimits.indeed / Math.max(1, startUrls.length))
    );
    return {
      actorId: DEFAULT_ACTORS.Indeed,
      readLimit: actorLimits.indeed,
      input: {
        startUrls,
        country: "IN",
        maxItemsPerSearch: perSearchLimit,
        parseCompanyDetails: false,
        saveOnlyUniqueItems: true,
      },
    };
  }

  const portalRolesQuery = queryPlan.individualRoles
    .slice(0, 4)
    .map((r) => (r.includes(" ") ? `"${r}"` : r))
    .join(" OR ");

  if (portal === "Naukri") {
    const jobAge = mapNaukriShineAge(params.dateFilterType, window.daysBack);
    return {
      actorId: DEFAULT_ACTORS.Naukri,
      readLimit: actorLimits.naukri,
      input: {
        keyword: portalRolesQuery,
        location: primaryLocation,
        jobAge: String(jobAge),
        sort: "date",
        maxResultsPerQuery: actorLimits.naukri,
      },
    };
  }

  // Shine
  const shineAge = mapNaukriShineAge(params.dateFilterType, window.daysBack);
  return {
    actorId: DEFAULT_ACTORS.Shine,
    readLimit: actorLimits.shine,
    input: {
      keyword: portalRolesQuery,
      location: primaryLocation,
      jobAge: String(shineAge),
      freshness: String(shineAge),
      sort: "date",
      boards: ["shine"],
      maxItemsPerBoard: actorLimits.shine,
      dedupe: true,
    },
  };
}

function buildNaukriInputs(
  params: ApifyExtractionParams,
  window: DateWindow,
  queryPlan: PortalQueryPlan,
  naukriRawLimit: number
): Array<{
  actorId: string;
  input: Record<string, unknown>;
  label: string;
  perQueryLimit: number;
}> {
  const cappedLocations = (
    params.locations.length > 0 ? params.locations : ["India"]
  ).slice(0, 3);
  const jobAge = mapNaukriShineAge(params.dateFilterType, window.daysBack);
  const allRoles = queryPlan.individualRoles;

  const chunks: string[][] = [];
  if (allRoles.length > 4) {
    chunks.push(allRoles.slice(0, 4), allRoles.slice(4, 8));
  } else {
    chunks.push(allRoles);
  }

  const validChunks = chunks.filter((c) => c.length > 0);
  const perQueryLimit = Math.max(
    1,
    Math.ceil(naukriRawLimit / Math.max(1, validChunks.length))
  );

  return validChunks.map((rolesSlice, idx) => {
    const keyword = rolesSlice
      .map((r) => (r.includes(" ") ? `"${r}"` : r))
      .join(" OR ");
    const loc = cappedLocations[idx % cappedLocations.length] || "India";
    return {
      actorId: DEFAULT_ACTORS.Naukri,
      label: `Naukri Query #${idx + 1}`,
      perQueryLimit,
      input: {
        keyword,
        location: loc,
        jobAge: String(jobAge),
        sort: "date",
        maxResultsPerQuery: perQueryLimit,
      },
    };
  });
}

/**
 * Extracts date-filtered, domain-rotated or role-matched job postings strictly from selected portals
 * via Apify Actors with oversampled limits so qualifier can yield up to 100 net-new unique companies.
 */
export async function extractJobsViaApify(
  params: ApifyExtractionParams
): Promise<ApifyExtractionResult> {
  const { apifyApiToken: token } = await getProviderApiKeys();
  if (!token) {
    await appendRunLog(params.searchRunId, {
      level: "WARN",
      source: "APIFY",
      message: "APIFY_API_TOKEN is not configured; skipping Apify portal extraction.",
    });
    return {
      jobs: [],
      rawDatasets: [],
      warnings: [
        "APIFY_API_TOKEN is not configured. Skipping Apify multi-portal scraping.",
      ],
      skippedDueToMissingToken: true,
      rawScrapedCount: 0,
      validNormalizedCount: 0,
      filteredOutByDate: 0,
      graceBufferedCount: 0,
      filteredOutByRole: 0,
      totalCostUsd: 0,
      sampledRoles: [],
      remainingRolesCount: 0,
      usedExplicitRoles: false,
    };
  }

  const allowedPortalMap = new Map<string, string>(
    PORTAL_OPTIONS.map((p) => [p.toLowerCase(), p])
  );
  const portals = Array.from(
    new Set(
      (params.portals ?? [])
        .map((p) => allowedPortalMap.get(String(p).trim().toLowerCase()))
        .filter((p): p is string => Boolean(p))
    )
  );

  // Strict platform isolation: never run unrequested platforms
  if (portals.length === 0) {
    await appendRunLog(params.searchRunId, {
      level: "WARN",
      source: "FILTER",
      message: "No valid job portals selected; skipping Apify extraction.",
    });
    return {
      jobs: [],
      rawDatasets: [],
      warnings: ["No valid job portals selected; skipping Apify extraction."],
      skippedDueToMissingToken: false,
      rawScrapedCount: 0,
      validNormalizedCount: 0,
      filteredOutByDate: 0,
      graceBufferedCount: 0,
      filteredOutByRole: 0,
      totalCostUsd: 0,
      sampledRoles: [],
      remainingRolesCount: 0,
      usedExplicitRoles: false,
    };
  }

  const client = new ApifyClient({ token });
  const window = resolveDateWindow(
    params.dateFilterType,
    params.customStartDate,
    params.customEndDate
  );
  const graceWindow = resolveGraceDateWindow(window, 3);

  const domain = resolveCanonicalDomain(params.industryDomain);
  const customRoleTerms = extractCustomRoleTerms(params.targetRoles, domain);
  const queryPlan = buildPortalQueries({
    industryDomain: domain,
    explicitRoles: customRoleTerms,
    sampleSize: 8,
    excludeRoles: params.excludeRoles,
  });

  if (queryPlan.individualRoles.length === 0) {
    await appendRunLog(params.searchRunId, {
      level: "INFO",
      source: "FILTER",
      message: `All domain role batches exhausted for ${domain}; stopping extraction.`,
    });
    return {
      jobs: [],
      rawDatasets: [],
      warnings: [],
      skippedDueToMissingToken: false,
      rawScrapedCount: 0,
      validNormalizedCount: 0,
      filteredOutByDate: 0,
      graceBufferedCount: 0,
      filteredOutByRole: 0,
      totalCostUsd: 0,
      sampledRoles: [],
      remainingRolesCount: 0,
      usedExplicitRoles: queryPlan.usedExplicitRoles,
    };
  }

  const roundLabel = params.roundNumber ? `Round ${params.roundNumber}: ` : "";

  await appendRunLog(params.searchRunId, {
    level: "INFO",
    source: "FILTER",
    message: `${roundLabel}Query plan prepared for ${domain} across ${portals.join(", ")} (${
      queryPlan.usedExplicitRoles ? "explicit roles" : "smart 8-role rotation"
    }, +3d grace buffer enabled).`,
    meta: {
      roundNumber: params.roundNumber ?? 1,
      domain,
      portals,
      locations: params.locations,
      dateFilterType: params.dateFilterType,
      windowStart: window.startDate.toISOString(),
      graceWindowStart: graceWindow.startDate.toISOString(),
      windowEnd: window.endDate.toISOString(),
      sampledRoles: queryPlan.individualRoles,
      remainingRolesCount: queryPlan.remainingRolesCount,
      linkedinBooleanQueries: queryPlan.linkedinBooleanQueries,
    },
  });

  const maxChargeUsd = params.maxChargeUsd ?? 1.0;
  const fallbackLocation = params.locations.join(", ") || "India";
  const actorLimits =
    params.perActorRawLimit ?? DEFAULT_PIPELINE_CONFIG.perActorRawLimit;

  const portalResults = await Promise.allSettled(
    portals.map(async (portal) => {
      const startedAt = Date.now();
      let items: unknown[] = [];
      let totalPortalCostUsd = 0;
      let primaryActorId = DEFAULT_ACTORS[portal as keyof typeof DEFAULT_ACTORS] || DEFAULT_ACTORS.Naukri;
      let primaryRunId = "unknown";

      try {
        if (portal === "Naukri") {
          const naukriTasks = buildNaukriInputs(
            params,
            window,
            queryPlan,
            actorLimits.naukri
          );
          primaryActorId = naukriTasks[0]?.actorId || DEFAULT_ACTORS.Naukri;

          await appendRunLog(params.searchRunId, {
            level: "INFO",
            source: "APIFY",
            message: `${roundLabel}Starting ${naukriTasks.length} parallel Naukri query run(s) (${primaryActorId}) (rawLimit=${actorLimits.naukri}, ${naukriTasks[0]?.perQueryLimit ?? actorLimits.naukri}/query).`,
            meta: {
              portal,
              actorId: primaryActorId,
              queriesCount: naukriTasks.length,
              rawLimit: actorLimits.naukri,
              inputs: naukriTasks.map((t) => t.input),
            },
          });

          const taskOutcomes = await Promise.allSettled(
            naukriTasks.map(async (task) => {
              const run = await runActorCancellable(
                client,
                task.actorId,
                task.input,
                { maxTotalChargeUsd: maxChargeUsd, timeoutSecs: 120 },
                params.searchRunId,
                params.signal
              );
              const cost =
                typeof (run as { usageTotalUsd?: unknown })?.usageTotalUsd === "number"
                  ? (run as { usageTotalUsd: number }).usageTotalUsd
                  : 0;
              const runId = (run as { id?: string })?.id ?? "unknown";
              let batchItems: unknown[] = [];
              if (run?.defaultDatasetId) {
                const listed = await client
                  .dataset(run.defaultDatasetId)
                  .listItems({ limit: task.perQueryLimit });
                batchItems = listed.items;
              }
              return { runId, cost, batchItems };
            })
          );

          if (params.signal?.aborted) {
            throw new RunCancelledError("Cancelled by user");
          }
          if (
            taskOutcomes.some(
              (o) =>
                o.status === "rejected" &&
                o.reason instanceof RunCancelledError
            )
          ) {
            throw new RunCancelledError("Cancelled by user");
          }

          const runIds: string[] = [];
          const seenNaukriUrls = new Set<string>();
          let succeededQueries = 0;

          for (const outcome of taskOutcomes) {
            if (outcome.status === "fulfilled") {
              succeededQueries += 1;
              runIds.push(outcome.value.runId);
              totalPortalCostUsd += outcome.value.cost;
              for (const rawEntry of outcome.value.batchItems) {
                const rec = rawEntry as Record<string, unknown>;
                const urlKey =
                  pickStr(rec, "jdURL", "jobUrl", "url", "link") ?? "";
                if (urlKey && seenNaukriUrls.has(urlKey)) continue;
                if (urlKey) seenNaukriUrls.add(urlKey);
                items.push(rawEntry);
              }
            }
          }

          if (succeededQueries === 0) {
            const firstErr = taskOutcomes.find((o) => o.status === "rejected");
            throw firstErr && firstErr.status === "rejected"
              ? firstErr.reason
              : new Error("All parallel Naukri queries failed.");
          }

          items = items.slice(0, actorLimits.naukri);
          primaryRunId = runIds.join(",");
        } else {
          const { actorId, input, readLimit } = buildActorInputForPortal(
            portal,
            params,
            window,
            queryPlan,
            actorLimits
          );
          primaryActorId = actorId;
          const actorTimeoutSecs = portal === "LinkedIn" ? 300 : 120;

          await appendRunLog(params.searchRunId, {
            level: "INFO",
            source: "APIFY",
            message: `${roundLabel}Starting ${portal} Apify actor (${actorId}) for ${fallbackLocation} (${params.dateFilterType}, rawLimit=${readLimit}, timeout=${actorTimeoutSecs}s).`,
            meta: {
              portal,
              actorId,
              location: fallbackLocation,
              timeframe: params.dateFilterType,
              limit: readLimit,
              timeoutSecs: actorTimeoutSecs,
              input,
            },
          });

          const run = await runActorCancellable(
            client,
            actorId,
            input,
            { maxTotalChargeUsd: maxChargeUsd, timeoutSecs: actorTimeoutSecs },
            params.searchRunId,
            params.signal
          );

          totalPortalCostUsd =
            typeof (run as { usageTotalUsd?: unknown })?.usageTotalUsd === "number"
              ? (run as { usageTotalUsd: number }).usageTotalUsd
              : 0;
          primaryRunId = (run as { id?: string })?.id ?? "unknown";

          if (!run?.defaultDatasetId) {
            const durationMs = Date.now() - startedAt;
            await Promise.all([
              recordApiUsage({
                provider: "apify",
                operation: `actor:${portal}`,
                modelOrActor: actorId,
                status: "SUCCESS",
                costUsd: totalPortalCostUsd,
                unitsCount: 0,
                durationMs,
                searchRunId: params.searchRunId,
              }),
              appendRunLog(params.searchRunId, {
                level: "WARN",
                source: "APIFY",
                message: `${portal} actor completed (runId=${primaryRunId}) with no dataset in ${durationMs}ms (${formatInrFromUsd(totalPortalCostUsd)}).`,
                meta: {
                  portal,
                  actorId,
                  runId: primaryRunId,
                  durationMs,
                  costInr: formatInrFromUsd(totalPortalCostUsd),
                },
              }),
            ]);
            return {
              portal,
              rawItems: [] as unknown[],
              strictItems: [] as ApifyJobItem[],
              bufferItems: [] as ApifyJobItem[],
              rawCount: 0,
              validSchemaCount: 0,
              filteredByDateCount: 0,
              graceBufferedCount: 0,
              filteredByRoleCount: 0,
              costUsd: totalPortalCostUsd,
            };
          }

          const listed = await client
            .dataset(run.defaultDatasetId)
            .listItems({ limit: readLimit });
          items = listed.items;
        }

        const durationMs = Date.now() - startedAt;

        await appendRunLog(params.searchRunId, {
          level: "SUCCESS",
          source: "APIFY",
          message: `${portal} completed (runId=${primaryRunId}, status=200 OK): ${items.length} raw record(s) in ${durationMs}ms (${formatInrFromUsd(totalPortalCostUsd)}).`,
          meta: {
            portal,
            actorId: primaryActorId,
            runId: primaryRunId,
            rawCount: items.length,
            durationMs,
            costUsd: totalPortalCostUsd,
            costInr: formatInrFromUsd(totalPortalCostUsd),
          },
        });

        const strictItems: ApifyJobItem[] = [];
        const bufferItems: ApifyJobItem[] = [];
        let validSchemaCount = 0;
        let filteredByDateCount = 0;
        let filteredByRoleCount = 0;
        let linkedInUnknownDateKept = 0;

        for (const rawItem of items) {
          const mapped = normalizeApifyRecord(
            rawItem as Record<string, unknown>,
            portal,
            fallbackLocation
          );
          if (!mapped) continue;
          validSchemaCount += 1;

          const sizeCheck = isCompanyAllowedBySizeTiers({
            companyName: mapped.companyName,
            employeeCount: mapped.rawEmployeeCount,
            companySizeLabel: mapped.rawCompanySize,
            tiers: params.companySizeTiers,
          });
          if (!sizeCheck.allowed) {
            await appendRunLog(params.searchRunId, {
              level: "INFO",
              source: "FILTER",
              message: `[SIZE-FILTER] Dropped ${mapped.companyName} (${
                sizeCheck.reason || "outside selected tiers"
              })`,
              meta: {
                company: mapped.companyName,
                portal,
                employeeCount: sizeCheck.employeeCount,
              },
            });
            continue;
          }

          if (
            queryPlan.usedExplicitRoles &&
            !matchesRoleKeywords(
              mapped.jobTitle,
              mapped.descriptionSnippet,
              customRoleTerms
            )
          ) {
            filteredByRoleCount += 1;
            continue;
          }

          if (mapped.postedAt === null) {
            // Trust LinkedIn's f_TPR server-side filter when timestamp is omitted/unparseable
            if (portal === "LinkedIn") {
              linkedInUnknownDateKept += 1;
              strictItems.push({
                ...mapped,
                isGraceBuffered: false,
                postedTimeframe:
                  mapped.postedTimeframe ??
                  (params.dateFilterType === "PAST_24H"
                    ? "Recent (24h)"
                    : `Recent (${params.dateFilterType.replace("PAST_", "").toLowerCase()})`),
              });
            } else {
              filteredByDateCount += 1;
            }
            continue;
          }

          if (isWithinDateWindow(mapped.postedAt, window)) {
            strictItems.push({
              ...mapped,
              isGraceBuffered: false,
            });
            continue;
          }

          // +1 to +3 day grace buffer so already-paid Apify scrapes are not discarded
          if (isWithinDateWindow(mapped.postedAt, graceWindow)) {
            const baseFrame =
              mapped.postedTimeframe || mapped.postedAt.toISOString().slice(0, 10);
            bufferItems.push({
              ...mapped,
              isGraceBuffered: true,
              postedTimeframe: baseFrame.includes("+3d buffer")
                ? baseFrame
                : `${baseFrame} · +3d buffer`,
            });
            continue;
          }

          filteredByDateCount += 1;
        }

        if (items.length > 0 && validSchemaCount === 0) {
          const sampleRaw = items[0] as Record<string, unknown>;
          await appendRunLog(params.searchRunId, {
            level: "WARN",
            source: "NORMALIZER",
            message: `${portal} returned ${items.length} raw items but 0 matched unified job schema (missing title/company/url).`,
            meta: {
              portal,
              sampleKeys:
                sampleRaw && typeof sampleRaw === "object"
                  ? Object.keys(sampleRaw)
                  : [],
              sampleSnippet: JSON.stringify(sampleRaw).slice(0, 400),
            },
          });
        } else {
          await appendRunLog(params.searchRunId, {
            level:
              strictItems.length + bufferItems.length > 0 ? "INFO" : "WARN",
            source: "NORMALIZER",
            message: `[NORMALIZER] ${portal}: Kept ${strictItems.length} strict${
              linkedInUnknownDateKept > 0
                ? ` (${linkedInUnknownDateKept} via LinkedIn f_TPR)`
                : ""
            } + ${bufferItems.length} within +1–3d grace buffer (dropped ${filteredByDateCount} older than buffer${
              filteredByRoleCount > 0 ? `, ${filteredByRoleCount} off-role` : ""
            }).`,
            meta: {
              portal,
              raw: items.length,
              validSchema: validSchemaCount,
              keptStrict: strictItems.length,
              keptLinkedInFTpr: linkedInUnknownDateKept,
              keptGraceBuffer: bufferItems.length,
              droppedOlderThanBuffer: filteredByDateCount,
              droppedByRole: filteredByRoleCount,
            },
          });
        }

        await recordApiUsage({
          provider: "apify",
          operation: `actor:${portal}`,
          modelOrActor: primaryActorId,
          status: "SUCCESS",
          costUsd: totalPortalCostUsd,
          unitsCount: items.length,
          durationMs,
          searchRunId: params.searchRunId,
        });

        return {
          portal,
          rawItems: items as unknown[],
          strictItems,
          bufferItems,
          rawCount: items.length,
          validSchemaCount,
          filteredByDateCount,
          graceBufferedCount: bufferItems.length,
          filteredByRoleCount,
          costUsd: totalPortalCostUsd,
        };
      } catch (err) {
        if (err instanceof RunCancelledError || params.signal?.aborted) {
          throw new RunCancelledError("Cancelled by user");
        }
        const msg = err instanceof Error ? err.message : String(err);
        const httpStatus =
          (err as { statusCode?: number; status?: number })?.statusCode ??
          (err as { status?: number })?.status ??
          null;
        await Promise.all([
          recordApiUsage({
            provider: "apify",
            operation: `actor:${portal}`,
            modelOrActor: primaryActorId,
            status: "ERROR",
            durationMs: Date.now() - startedAt,
            errorMessage: msg,
            searchRunId: params.searchRunId,
          }),
          recordAppLog({
            level: "ERROR",
            source: "apify",
            message: `${portal} Apify actor (${primaryActorId}) failed: ${msg}`,
            metadata: {
              searchRunId: params.searchRunId,
              portal,
              actorId: primaryActorId,
              httpStatus,
            },
          }),
          appendRunLog(params.searchRunId, {
            level: "ERROR",
            source: "APIFY",
            message: `${portal} Apify actor (${primaryActorId}) failed${
              httpStatus ? ` (HTTP ${httpStatus})` : ""
            }: ${msg}`,
            meta: {
              portal,
              actorId: primaryActorId,
              httpStatus,
              durationMs: Date.now() - startedAt,
            },
          }),
        ]);
        throw err;
      }
    })
  );

  const strictJobs: ApifyJobItem[] = [];
  const graceBufferJobs: ApifyJobItem[] = [];
  const rawDatasets: Array<{ portal: string; items: unknown[] }> = [];
  const warnings: string[] = [];
  let rawScrapedCount = 0;
  let validNormalizedCount = 0;
  let filteredOutByDate = 0;
  let graceBufferedCount = 0;
  let filteredOutByRole = 0;
  let totalCostUsd = 0;

  portalResults.forEach((res, idx) => {
    const portalName = portals[idx];
    if (res.status === "fulfilled") {
      strictJobs.push(...res.value.strictItems);
      graceBufferJobs.push(...res.value.bufferItems);
      rawDatasets.push({ portal: portalName, items: res.value.rawItems });
      rawScrapedCount += res.value.rawCount;
      validNormalizedCount += res.value.validSchemaCount;
      filteredOutByDate += res.value.filteredByDateCount;
      graceBufferedCount += res.value.graceBufferedCount;
      filteredOutByRole += res.value.filteredByRoleCount;
      totalCostUsd += res.value.costUsd;
    } else if (res.reason instanceof RunCancelledError) {
      throw res.reason;
    } else {
      const reason =
        res.reason instanceof Error ? res.reason.message : String(res.reason);
      warnings.push(`${portalName} Apify extraction failed: ${reason}`);
    }
  });

  // Prioritize strict-window postings first, then +1 to +3 day grace buffer postings
  const jobs = [...strictJobs, ...graceBufferJobs].slice(
    0,
    MAX_OVERSAMPLED_JOBS_FOR_QUALIFICATION
  );

  return {
    jobs,
    rawDatasets,
    warnings,
    skippedDueToMissingToken: false,
    rawScrapedCount,
    validNormalizedCount,
    filteredOutByDate,
    graceBufferedCount,
    filteredOutByRole,
    totalCostUsd,
    sampledRoles: queryPlan.individualRoles,
    remainingRolesCount: queryPlan.remainingRolesCount,
    usedExplicitRoles: queryPlan.usedExplicitRoles,
  };
}
