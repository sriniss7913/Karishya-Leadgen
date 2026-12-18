import {
  isAllowedSeniorDecisionMaker,
  isValidDirectLinkedInProfileUrl,
  normalizeIndianPhone,
} from "@/lib/normalize";

const GETPROSPECT_API_BASE = "https://api.getprospect.com/v2";

export interface GetProspectEnrichResult {
  email: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  position: string | null;
  linkedinUrl: string | null;
  emailStatus: string | null;
  resolvedDomain: string | null;
  source:
    | "getprospect_people_enrich"
    | "getprospect_email_finder"
    | "getprospect_people_search";
  creditsUsed: number;
}

interface GetProspectPersonRaw {
  id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  name?: string | null;
  linkedin_url?: string | null;
  job_title?: string | null;
  position?: string | null;
  primary_position?: {
    title?: string | null;
    company?: {
      name?: string | null;
      domain?: string | null;
    } | null;
  } | null;
  has_email?: boolean | null;
  email?:
    | string
    | {
        address?: string | null;
        status?: string | null;
        revealed?: boolean | null;
      }
    | null;
  phone?: string | null;
  phones?: string[] | null;
  mobile_phone?:
    | string
    | {
        number?: string | null;
        status?: string | null;
        revealed?: boolean | null;
      }
    | null;
}

const PORTAL_HOST_PATTERN =
  /(?:^|\.)(naukri\.com|indeed\.com|indeed\.co\.in|shine\.com|linkedin\.com|foundit\.in|monsterindia\.com|glassdoor\.com|glassdoor\.co\.in)$/i;

const EXCLUDED_EMAIL_LOCALS = new Set([
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
  "mailer-daemon",
  "postmaster",
  "privacy",
  "legal",
  "abuse",
]);

const PLACEHOLDER_NAME_PATTERN =
  /\b(hr\s*desk|talent\s*desk|hiring\s*contact|hiring\s*lead|job\s*poster|office|contact|decision\s*maker|unknown|recruiting|admin|team)\b/i;

const TARGET_DECISION_MAKER_TITLES = [
  "Head of HR",
  "HR Head",
  "Head of Recruitment",
  "Head of Talent Acquisition",
  "Talent Acquisition Manager",
  "HR Manager",
  "VP of HR",
  "CHRO",
  "Chief People Officer",
  "Founder",
  "Co-Founder",
  "CEO",
  "Chief Executive Officer",
  "Managing Director",
  "Owner",
  "Director",
];

const EXECUTIVE_SEARCH_KEYWORDS = [
  "head of hr",
  "hr head",
  "head of recruitment",
  "head of talent",
  "talent acquisition",
  "human resources",
  "hr manager",
  "chro",
  "chief people",
  "vp hr",
  "founder",
  "co-founder",
  "ceo",
  "chief executive",
  "managing director",
  "owner",
  "director",
];

export function extractCleanCompanyDomain(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(
        trimmed.startsWith("http") ? trimmed : `https://${trimmed}`
      );
      const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
      if (!host || !host.includes(".") || PORTAL_HOST_PATTERN.test(host)) {
        continue;
      }
      return host;
    } catch {
      continue;
    }
  }
  return null;
}

function normalizeCompanyLinkedinUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const cleaned = rawUrl.trim().split("?")[0].split("#")[0].replace(/\/+$/, "");
  const normalized = cleaned.replace(/^http:\/\//i, "https://");
  const match = normalized.match(
    /^https:\/\/(?:(?:www|in)\.)?linkedin\.com\/company\/([a-zA-Z0-9_%-]+)$/i
  );
  return match ? `https://www.linkedin.com/company/${match[1]}` : null;
}

export function isNamedPerson(fullName?: string | null): fullName is string {
  if (!fullName || typeof fullName !== "string") return false;
  const clean = fullName.trim();
  if (!clean || PLACEHOLDER_NAME_PATTERN.test(clean)) return false;
  const words = clean.split(/\s+/).filter((w) => w.length >= 2);
  return words.length >= 2;
}

function splitName(fullName: string): {
  firstName: string;
  lastName: string;
} | null {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

function normalizeGetProspectPhone(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const indian = normalizeIndianPhone(raw);
  if (indian) return indian.formatted;

  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (
    digits.length >= 8 &&
    digits.length <= 15 &&
    !/^(\d)\1{6,}$/.test(digits)
  ) {
    return trimmed.startsWith("+") ? trimmed : `+${digits}`;
  }
  return null;
}

function extractValidEmail(
  rawEmail: GetProspectPersonRaw["email"]
): { email: string | null; status: string | null } {
  let candidate: string | null = null;
  let status: string | null = null;

  if (typeof rawEmail === "string") {
    candidate = rawEmail;
  } else if (rawEmail && typeof rawEmail === "object") {
    candidate = rawEmail.address ?? null;
    status = rawEmail.status ?? null;
  }

  if (!candidate || typeof candidate !== "string") {
    return { email: null, status };
  }
  const clean = candidate.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { email: null, status };
  }
  if (status && status.toLowerCase() === "invalid") {
    return { email: null, status };
  }
  const local = clean.split("@")[0] ?? "";
  if (!local || EXCLUDED_EMAIL_LOCALS.has(local)) {
    return { email: null, status };
  }
  return { email: clean, status };
}

function extractValidPhone(person: GetProspectPersonRaw): string | null {
  const candidates: Array<string | null | undefined> = [];
  if (typeof person.mobile_phone === "string") {
    candidates.push(person.mobile_phone);
  } else if (person.mobile_phone && typeof person.mobile_phone === "object") {
    candidates.push(person.mobile_phone.number);
  }
  candidates.push(person.phone);
  if (Array.isArray(person.phones)) {
    candidates.push(...person.phones);
  }

  for (const raw of candidates) {
    const normalized = normalizeGetProspectPhone(raw);
    if (normalized) return normalized;
  }
  return null;
}

function extractPersonFields(person: GetProspectPersonRaw): {
  email: string | null;
  emailStatus: string | null;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  position: string | null;
  linkedinUrl: string | null;
} {
  const { email, status: emailStatus } = extractValidEmail(person.email);
  const phone = extractValidPhone(person);
  const firstName = person.first_name?.trim() || null;
  const lastName = person.last_name?.trim() || null;
  const combinedName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const fullName =
    person.full_name?.trim() ||
    person.name?.trim() ||
    combinedName ||
    null;
  const position =
    person.primary_position?.title?.trim() ||
    person.job_title?.trim() ||
    person.position?.trim() ||
    null;
  const linkedinUrl = isValidDirectLinkedInProfileUrl(person.linkedin_url);

  return {
    email,
    emailStatus,
    phone,
    firstName,
    lastName,
    fullName,
    position,
    linkedinUrl,
  };
}

async function postGetProspect<T>(
  path: string,
  apiKey: string,
  payload: Record<string, unknown>,
  options?: { allowNotFound?: boolean }
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const res = await fetch(`${GETPROSPECT_API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "x-api-key": apiKey.trim(),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });

  const raw = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    data?: T;
    message?: string;
    error?: string;
    errors?: Array<{ message?: string; detail?: string } | string>;
  };

  if (options?.allowNotFound && res.status === 404) {
    return { ok: false, status: 404, data: null };
  }

  if (!res.ok) {
    if (res.status === 402) {
      throw new Error(
        "GetProspect credits or wallet balance exhausted (HTTP 402)."
      );
    }
    const firstErr = Array.isArray(raw.errors) ? raw.errors[0] : undefined;
    const arrayErrMsg =
      typeof firstErr === "string"
        ? firstErr
        : firstErr?.message || firstErr?.detail;
    const detail =
      (typeof raw.message === "string" && raw.message) ||
      (typeof raw.error === "string" && raw.error) ||
      arrayErrMsg ||
      `GetProspect API returned HTTP ${res.status}`;
    throw new Error(detail);
  }

  return {
    ok: true,
    status: res.status,
    data: (raw.data ?? (raw as unknown as T)) || null,
  };
}

function scoreSearchCandidate(person: GetProspectPersonRaw): number {
  const title =
    person.primary_position?.title?.trim() ||
    person.job_title?.trim() ||
    person.position?.trim() ||
    "";
  const lower = title.toLowerCase();

  let score = 0;
  if (isAllowedSeniorDecisionMaker(title)) {
    score += 60;
  } else if (EXECUTIVE_SEARCH_KEYWORDS.some((kw) => lower.includes(kw))) {
    score += 45;
  } else if (title) {
    score -= 20;
  }

  if (/\b(hr|human\s*resources|talent\s*acquisition|recruit|people)\b/i.test(lower)) {
    score += 20;
  }
  if (/\b(founder|co-?founder|ceo|chief\s*executive|managing\s*director|owner)\b/i.test(lower)) {
    score += 15;
  }

  if (person.has_email) {
    score += 30;
  }
  const mobileObj =
    person.mobile_phone && typeof person.mobile_phone === "object"
      ? person.mobile_phone
      : null;
  if (mobileObj?.status === "available" || mobileObj?.status === "found") {
    score += 25;
  }
  if (isValidDirectLinkedInProfileUrl(person.linkedin_url)) {
    score += 10;
  }

  return score;
}

export async function enrichWithGetProspect(params: {
  apiKey: string;
  companyName: string;
  domain?: string | null;
  website?: string | null;
  companyLinkedinUrl?: string | null;
  fullName?: string | null;
  linkedinUrl?: string | null;
}): Promise<GetProspectEnrichResult | null> {
  const apiKey = params.apiKey.trim();
  const companyName = params.companyName.trim();
  let cleanDomain = extractCleanCompanyDomain(params.domain, params.website);
  const companyLinkedinUrl = normalizeCompanyLinkedinUrl(
    params.companyLinkedinUrl
  );
  const cleanPersonLinkedin = isValidDirectLinkedInProfileUrl(params.linkedinUrl);
  const namedPerson = isNamedPerson(params.fullName)
    ? params.fullName.trim()
    : null;

  let creditsUsed = 0;
  let bestResult: GetProspectEnrichResult | null = null;

  const mergeResult = (
    current: GetProspectEnrichResult | null,
    incoming: Partial<GetProspectEnrichResult>,
    source: GetProspectEnrichResult["source"]
  ): GetProspectEnrichResult | null => {
    const email = incoming.email || current?.email || null;
    const phone = incoming.phone || current?.phone || null;
    if (!email && !phone) return current;
    return {
      email,
      phone,
      firstName: incoming.firstName || current?.firstName || null,
      lastName: incoming.lastName || current?.lastName || null,
      fullName: incoming.fullName || current?.fullName || null,
      position: incoming.position || current?.position || null,
      linkedinUrl: incoming.linkedinUrl || current?.linkedinUrl || null,
      emailStatus: incoming.emailStatus || current?.emailStatus || null,
      resolvedDomain: cleanDomain,
      source: current ? current.source : source,
      creditsUsed,
    };
  };

  // Step 0: Resolve company domain via /v2/companies/enrich if domain is missing
  if (!cleanDomain && (companyLinkedinUrl || companyName)) {
    try {
      const companyRes = await postGetProspect<{
        website?: string | null;
        email?: { domain?: string | null } | null;
      }>(
        "/companies/enrich",
        apiKey,
        {
          data: {
            ...(companyLinkedinUrl ? { linkedin_url: companyLinkedinUrl } : {}),
            ...(companyName ? { company_name: companyName } : {}),
          },
        },
        { allowNotFound: true }
      );
      if (companyRes.data) {
        cleanDomain = extractCleanCompanyDomain(
          companyRes.data.email?.domain,
          companyRes.data.website
        );
      }
    } catch {
      // Non-fatal: continue with company_name fallback
    }
  }

  // Step 1: Named senior contact or direct LinkedIn URL lookup (both email & phone)
  if (cleanPersonLinkedin || (namedPerson && (cleanDomain || companyName))) {
    const nameParts = namedPerson ? splitName(namedPerson) : null;
    const dataPayload: Record<string, unknown> = {};
    if (cleanPersonLinkedin) {
      dataPayload.linkedin_url = cleanPersonLinkedin;
    }
    if (nameParts) {
      dataPayload.first_name = nameParts.firstName;
      dataPayload.last_name = nameParts.lastName;
    }
    if (cleanDomain) {
      dataPayload.company_domain = cleanDomain;
    } else if (companyName) {
      dataPayload.company_name = companyName;
    }

    const enrichRes = await postGetProspect<GetProspectPersonRaw>(
      "/people/enrich",
      apiKey,
      {
        data: dataPayload,
        enrich_email: true,
        enrich_phone: true,
      },
      { allowNotFound: true }
    );

    if (enrichRes.data) {
      const extracted = extractPersonFields(enrichRes.data);
      if (extracted.email) creditsUsed += 1;
      if (extracted.phone) creditsUsed += 1;
      bestResult = mergeResult(
        bestResult,
        extracted,
        "getprospect_people_enrich"
      );
    }

    // Fallback to Email Finder if named person had no email returned
    if (!bestResult?.email && namedPerson && (cleanDomain || companyName)) {
      const finderRes = await postGetProspect<{
        email?: string | null;
        status?: string | null;
        first_name?: string | null;
        last_name?: string | null;
        full_name?: string | null;
        position?: string | null;
        linkedin_url?: string | null;
      }>(
        "/email/find",
        apiKey,
        {
          data: {
            full_name: namedPerson,
            ...(cleanDomain ? { domain: cleanDomain } : { company: companyName }),
          },
        },
        { allowNotFound: true }
      );

      if (finderRes.data?.email) {
        const { email, status } = extractValidEmail({
          address: finderRes.data.email,
          status: finderRes.data.status,
        });
        if (email) {
          creditsUsed += 1;
          bestResult = mergeResult(
            bestResult,
            {
              email,
              emailStatus: status,
              firstName: finderRes.data.first_name?.trim() || null,
              lastName: finderRes.data.last_name?.trim() || null,
              fullName: finderRes.data.full_name?.trim() || namedPerson,
              position: finderRes.data.position?.trim() || null,
              linkedinUrl: isValidDirectLinkedInProfileUrl(
                finderRes.data.linkedin_url
              ),
            },
            "getprospect_email_finder"
          );
        }
      }
    }
  }

  // Step 2: Free People Search by Domain (or Company Name) + Senior Decision-Maker Titles
  // Runs if we still miss either email or phone, revealing only top candidate(s) with availability
  if ((!bestResult?.email || !bestResult?.phone) && (cleanDomain || companyName)) {
    const baseCompanyFilter = cleanDomain
      ? {
          domain: {
            include: [cleanDomain],
            match_mode: "ORGANIZATION",
          },
        }
      : {
          name: {
            include: [companyName],
            match_mode: "EXACT",
          },
        };

    const runSearch = async (withIndiaFilter: boolean) => {
      const filters: Record<string, unknown> = {
        company: baseCompanyFilter,
        person_job_title: {
          include: TARGET_DECISION_MAKER_TITLES,
        },
      };
      if (withIndiaFilter) {
        filters.person_location = { include: ["India"] };
      }

      const searchRes = await postGetProspect<{
        items?: GetProspectPersonRaw[];
      }>("/people/search", apiKey, {
        filters,
        enrich_email: false,
        enrich_phone: false,
        per_page: 25,
        page: 1,
      });
      return Array.isArray(searchRes.data?.items) ? searchRes.data.items : [];
    };

    let items = await runSearch(true);
    if (items.length === 0 && cleanDomain) {
      items = await runSearch(false);
    }

    const sortedCandidates = items
      .filter((item) => Boolean(item.id))
      .map((item) => ({ item, score: scoreSearchCandidate(item) }))
      .filter(({ item, score }) => {
        if (score < 0) return false;
        const emailExplicitlyMissing = item.has_email === false;
        const mobileStatus =
          item.mobile_phone && typeof item.mobile_phone === "object"
            ? item.mobile_phone.status
            : null;
        const phoneExplicitlyMissing =
          mobileStatus === "not_found" || mobileStatus === "unavailable";
        if (emailExplicitlyMissing && phoneExplicitlyMissing) return false;
        // If we already have email and only seek phone, only spend credits on candidates with phone available
        if (
          bestResult?.email &&
          !bestResult?.phone &&
          mobileStatus &&
          mobileStatus !== "available" &&
          mobileStatus !== "found"
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.score - a.score);

    for (const { item } of sortedCandidates.slice(0, 2)) {
      if (bestResult?.email && bestResult?.phone) break;
      if (!item.id) continue;

      const needEmail = !bestResult?.email;
      const needPhone = !bestResult?.phone;

      const revealedRes = await postGetProspect<GetProspectPersonRaw>(
        "/people/enrich",
        apiKey,
        {
          data: { id: item.id },
          enrich_email: needEmail,
          enrich_phone: needPhone,
        },
        { allowNotFound: true }
      );

      if (!revealedRes.data) continue;
      const extracted = extractPersonFields(revealedRes.data);
      if (needEmail && extracted.email) creditsUsed += 1;
      if (needPhone && extracted.phone) creditsUsed += 1;

      if (extracted.email || extracted.phone) {
        bestResult = mergeResult(
          bestResult,
          extracted,
          "getprospect_people_search"
        );
      }
      if (bestResult?.email && bestResult?.phone) break;
    }
  }

  if (!bestResult) {
    return null;
  }

  return {
    email: bestResult.email,
    phone: bestResult.phone,
    firstName: bestResult.firstName,
    lastName: bestResult.lastName,
    fullName: bestResult.fullName,
    position: bestResult.position,
    linkedinUrl: bestResult.linkedinUrl,
    emailStatus: bestResult.emailStatus,
    resolvedDomain: cleanDomain,
    source: bestResult.source,
    creditsUsed,
  };
}
