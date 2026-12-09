import { ApifyClient } from "apify-client";
import type { DateFilterType } from "@prisma/client";
import {
  isWithinDateWindow,
  parsePostedDate,
  resolveDateWindow,
  type DateWindow,
} from "@/lib/dateFilter";
import {
  buildPortalQueries,
  type PortalQueryPlan,
} from "@/config/domainRoleExpansions";
import { PORTAL_OPTIONS } from "@/lib/utils";
import { recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { resolveCanonicalDomain } from "@/lib/industryDomains";

const MAX_OVERSAMPLED_JOBS_FOR_QUALIFICATION = 250;
const LINKEDIN_OVERSAMPLED_LIMIT = 150;
const PORTAL_OVERSAMPLED_LIMIT = 60;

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
  salaryText: string | null;
  jobPosterName: string | null;
  jobPosterProfileUrl: string | null;
  posterEmail?: string | null;
  posterPhone?: string | null;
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
}

export interface ApifyExtractionResult {
  jobs: ApifyJobItem[];
  rawDatasets: Array<{ portal: string; items: unknown[] }>;
  warnings: string[];
  skippedDueToMissingToken: boolean;
  filteredOutByDate: number;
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

function normalizeApifyRecord(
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
  const jobUrl = pickStr(raw, "url", "jobUrl", "link", "applyUrl", "jobLink");

  if (!companyName || !jobTitle || !jobUrl) return null;

  const location =
    pickStr(raw, "location", "formattedLocation", "city", "jobLocation") ||
    fallbackLocation;

  const rawDateVal =
    (raw.postedAt as string | number | undefined) ??
    (raw.publishedAt as string | number | undefined) ??
    (raw.datePosted as string | number | undefined) ??
    (raw.createdAt as string | number | undefined) ??
    (raw.listedAt as string | number | undefined) ??
    (raw.postedDate as string | number | undefined) ??
    (raw.postDate as string | number | undefined) ??
    (raw.publishedDate as string | number | undefined) ??
    (raw.createdDate as string | number | undefined) ??
    (raw.date_posted as string | number | undefined) ??
    (raw.posted_at as string | number | undefined) ??
    (raw.timestamp as string | number | undefined) ??
    null;

  const postedTimeframe = pickStr(
    raw,
    "postedTime",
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

  const salaryText = pickStr(raw, "salary", "salaryText", "compensation", "ctc");
  const jobPosterName = pickStr(
    raw,
    "posterFullName",
    "jobPosterName",
    "posterName",
    "recruiterName",
    "hiringManagerName"
  );
  const jobPosterProfileUrl = pickStr(
    raw,
    "posterProfileUrl",
    "jobPosterProfileUrl",
    "recruiterProfileUrl",
    "hiringManagerUrl"
  );

  const companyWebsite = pickStr(raw, "companyWebsite", "companyUrl", "website");
  const companyLinkedinUrl = pickStr(
    raw,
    "companyLinkedinUrl",
    "companyProfileUrl",
    "linkedinCompanyUrl"
  );

  const desc = pickStr(raw, "descriptionText", "description", "snippet");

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

  let posterPhone = pickStr(
    raw,
    "recruiterPhone",
    "contactPhone",
    "hrPhone",
    "whatsapp",
    "whatsappNumber",
    "phone",
    "phoneNumber"
  );
  if (!posterPhone && desc) {
    const phoneMatch = desc.match(/(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/);
    if (phoneMatch) {
      posterPhone = phoneMatch[0].trim();
    }
  }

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
    posterPhone,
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
  queryPlan: PortalQueryPlan
): { actorId: string; input: Record<string, unknown> } {
  const cappedLocations = (
    params.locations.length > 0 ? params.locations : ["India"]
  ).slice(0, 3);
  const primaryLocation = cappedLocations[0] || "India";

  if (portal === "LinkedIn") {
    const fTpr = mapLinkedInFpr(params.dateFilterType, window.daysBack);
    // Use grouped Boolean OR queries (4 roles each -> 2 queries covering 8 distinct roles)
    // across primary/top locations with oversampled limitPerSource = 150.
    const linkedinLocations = cappedLocations.slice(0, 2);
    const urls = queryPlan.linkedinBooleanQueries.flatMap((booleanQuery) =>
      linkedinLocations.map(
        (loc) =>
          `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(
            booleanQuery
          )}&location=${encodeURIComponent(loc)}&f_TPR=${fTpr}`
      )
    );
    return {
      actorId: DEFAULT_ACTORS.LinkedIn,
      input: {
        urls,
        limitPerSource: LINKEDIN_OVERSAMPLED_LIMIT,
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
    return {
      actorId: DEFAULT_ACTORS.Indeed,
      input: {
        startUrls,
        country: "IN",
        maxItemsPerSearch: PORTAL_OVERSAMPLED_LIMIT,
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
      input: {
        keyword: portalRolesQuery,
        location: primaryLocation,
        jobAge: String(jobAge),
        sort: "date",
        maxResultsPerQuery: PORTAL_OVERSAMPLED_LIMIT,
      },
    };
  }

  // Shine
  const shineAge = mapNaukriShineAge(params.dateFilterType, window.daysBack);
  return {
    actorId: DEFAULT_ACTORS.Shine,
    input: {
      keyword: portalRolesQuery,
      location: primaryLocation,
      jobAge: String(shineAge),
      freshness: String(shineAge),
      sort: "date",
      boards: ["shine"],
      maxItemsPerBoard: PORTAL_OVERSAMPLED_LIMIT,
      dedupe: true,
    },
  };
}

/**
 * Extracts date-filtered, domain-rotated or role-matched job postings strictly from selected portals
 * via Apify Actors with oversampled limits so qualifier can yield up to 100 net-new unique companies.
 */
export async function extractJobsViaApify(
  params: ApifyExtractionParams
): Promise<ApifyExtractionResult> {
  const token = process.env.APIFY_API_TOKEN?.trim();
  if (!token) {
    return {
      jobs: [],
      rawDatasets: [],
      warnings: [
        "APIFY_API_TOKEN is not configured. Skipping Apify multi-portal scraping.",
      ],
      skippedDueToMissingToken: true,
      filteredOutByDate: 0,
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
    return {
      jobs: [],
      rawDatasets: [],
      warnings: ["No valid job portals selected; skipping Apify extraction."],
      skippedDueToMissingToken: false,
      filteredOutByDate: 0,
    };
  }

  const client = new ApifyClient({ token });
  const window = resolveDateWindow(
    params.dateFilterType,
    params.customStartDate,
    params.customEndDate
  );

  const domain = resolveCanonicalDomain(params.industryDomain);
  const customRoleTerms = extractCustomRoleTerms(params.targetRoles, domain);
  const queryPlan = buildPortalQueries({
    industryDomain: domain,
    explicitRoles: customRoleTerms,
    sampleSize: 8,
  });

  const maxChargeUsd = params.maxChargeUsd ?? 1.0;
  const fallbackLocation = params.locations.join(", ") || "India";

  const portalResults = await Promise.allSettled(
    portals.map(async (portal) => {
      const { actorId, input } = buildActorInputForPortal(
        portal,
        params,
        window,
        queryPlan
      );
      const portalReadLimit =
        portal === "LinkedIn"
          ? LINKEDIN_OVERSAMPLED_LIMIT
          : PORTAL_OVERSAMPLED_LIMIT;
      const startedAt = Date.now();
      try {
        const run = await client.actor(actorId).call(input, {
          maxTotalChargeUsd: maxChargeUsd,
          timeout: 120,
          waitSecs: 130,
          log: null,
        });

        const costUsd =
          typeof (run as { usageTotalUsd?: unknown })?.usageTotalUsd === "number"
            ? ((run as { usageTotalUsd: number }).usageTotalUsd)
            : 0;

        if (!run?.defaultDatasetId) {
          await recordApiUsage({
            provider: "apify",
            operation: `actor:${portal}`,
            modelOrActor: actorId,
            status: "SUCCESS",
            costUsd,
            unitsCount: 0,
            durationMs: Date.now() - startedAt,
            searchRunId: params.searchRunId,
          });
          return {
            portal,
            rawItems: [] as unknown[],
            items: [] as ApifyJobItem[],
            filteredCount: 0,
          };
        }

        const { items } = await client.dataset(run.defaultDatasetId).listItems({
          limit: portalReadLimit,
        });

        const normalized: ApifyJobItem[] = [];
        let filteredCount = 0;

        for (const rawItem of items) {
          const mapped = normalizeApifyRecord(
            rawItem as Record<string, unknown>,
            portal,
            fallbackLocation
          );
          if (!mapped) continue;

          if (!isWithinDateWindow(mapped.postedAt, window)) {
            filteredCount += 1;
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
            continue;
          }

          normalized.push(mapped);
        }

        await recordApiUsage({
          provider: "apify",
          operation: `actor:${portal}`,
          modelOrActor: actorId,
          status: "SUCCESS",
          costUsd,
          unitsCount: items.length,
          durationMs: Date.now() - startedAt,
          searchRunId: params.searchRunId,
        });

        return {
          portal,
          rawItems: items as unknown[],
          items: normalized,
          filteredCount,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await recordApiUsage({
          provider: "apify",
          operation: `actor:${portal}`,
          modelOrActor: actorId,
          status: "ERROR",
          durationMs: Date.now() - startedAt,
          errorMessage: msg,
          searchRunId: params.searchRunId,
        });
        await recordAppLog({
          level: "ERROR",
          source: "apify",
          message: `${portal} Apify actor (${actorId}) failed: ${msg}`,
          metadata: {
            searchRunId: params.searchRunId,
            portal,
            actorId,
          },
        });
        throw err;
      }
    })
  );

  const jobs: ApifyJobItem[] = [];
  const rawDatasets: Array<{ portal: string; items: unknown[] }> = [];
  const warnings: string[] = [];
  let filteredOutByDate = 0;

  portalResults.forEach((res, idx) => {
    const portalName = portals[idx];
    if (res.status === "fulfilled") {
      jobs.push(...res.value.items);
      rawDatasets.push({ portal: portalName, items: res.value.rawItems });
      filteredOutByDate += res.value.filteredCount;
    } else {
      const reason =
        res.reason instanceof Error ? res.reason.message : String(res.reason);
      warnings.push(`${portalName} Apify extraction failed: ${reason}`);
    }
  });

  return {
    jobs: jobs.slice(0, MAX_OVERSAMPLED_JOBS_FOR_QUALIFICATION),
    rawDatasets,
    warnings,
    skippedDueToMissingToken: false,
    filteredOutByDate,
  };
}
