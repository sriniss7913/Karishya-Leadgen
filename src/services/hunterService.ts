import { isValidDirectLinkedInProfileUrl, normalizeIndianPhone } from "@/lib/normalize";

export interface HunterEnrichResult {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  position: string | null;
  confidence: number;
  linkedinUrl: string | null;
  phone: string | null;
  source: "hunter_email_finder" | "hunter_domain_search" | "hunter_company_find";
}

interface HunterEmailItem {
  value?: string;
  type?: string;
  confidence?: number;
  first_name?: string | null;
  last_name?: string | null;
  position?: string | null;
  linkedin?: string | null;
  phone_number?: string | null;
  verification?: {
    status?: string | null;
  } | null;
}

const EXCLUDED_LOCAL_PARTS = new Set([
  "info",
  "hr",
  "careers",
  "career",
  "privacy",
  "datasubjectrights",
  "support",
  "admin",
  "noreply",
  "no-reply",
  "jobs",
  "hello",
  "contact",
  "sales",
  "marketing",
]);

const GENERIC_NAME_PATTERN =
  /\b(hr\s*desk|office|contact|decision\s*maker|unknown|recruiting|admin|team)\b/i;

const EXECUTIVE_KEYWORDS = [
  "founder",
  "co-founder",
  "ceo",
  "chief executive",
  "managing director",
  "director",
  "vp",
  "head",
  "hr",
  "human resources",
  "talent",
  "recruit",
  "people",
];

function isNamedPerson(fullName?: string | null): fullName is string {
  if (!fullName || typeof fullName !== "string") return false;
  const clean = fullName.trim();
  if (!clean || GENERIC_NAME_PATTERN.test(clean)) return false;
  const words = clean.split(/\s+/).filter((w) => w.length >= 2);
  return words.length >= 2;
}

function normalizeHunterPhone(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const indian = normalizeIndianPhone(raw);
  if (indian) return indian.formatted;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 15 && !/^(\d)\1{6,}$/.test(digits)) {
    return trimmed.startsWith("+") ? trimmed : `+${digits}`;
  }
  return null;
}

function isExcludedEmail(email: string): boolean {
  const local = email.split("@")[0]?.toLowerCase().trim() ?? "";
  return !local || EXCLUDED_LOCAL_PARTS.has(local);
}

async function fetchHunterJson<T>(url: string, apiKey: string): Promise<T> {
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-API-KEY": apiKey.trim(),
    },
    signal: AbortSignal.timeout(15_000),
  });

  const body = (await res.json().catch(() => ({}))) as {
    data?: T;
    errors?: Array<{ details?: string; id?: string }>;
  };

  if (!res.ok) {
    const detail =
      body.errors?.[0]?.details ||
      body.errors?.[0]?.id ||
      `Hunter.io API returned HTTP ${res.status}`;
    throw new Error(detail);
  }

  return (body.data ?? {}) as T;
}

function scoreDomainSearchEmail(
  item: HunterEmailItem,
  targetDesignation?: string | null
): number {
  let score = typeof item.confidence === "number" ? item.confidence : 0;
  const pos = (item.position ?? "").toLowerCase();

  if (item.verification?.status === "valid") {
    score += 25;
  }

  if (pos) {
    const targetTokens = (targetDesignation ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 2);
    for (const token of targetTokens) {
      if (pos.includes(token)) {
        score += 35;
        break;
      }
    }
    for (const kw of EXECUTIVE_KEYWORDS) {
      if (pos.includes(kw)) {
        score += 40;
        break;
      }
    }
  }

  return score;
}

export async function enrichWithHunter(params: {
  apiKey: string;
  companyName: string;
  domain?: string | null;
  fullName?: string | null;
  targetDesignation?: string | null;
}): Promise<HunterEnrichResult | null> {
  const apiKey = params.apiKey.trim();
  const cleanDomain = params.domain?.trim().replace(/^www\./i, "") || null;
  const companyParam = cleanDomain
    ? `domain=${encodeURIComponent(cleanDomain)}`
    : `company=${encodeURIComponent(params.companyName.trim())}`;

  // Step 1: Named Person Lookup (GET /v2/email-finder)
  if (isNamedPerson(params.fullName)) {
    const finderUrl = `https://api.hunter.io/v2/email-finder?full_name=${encodeURIComponent(
      params.fullName.trim()
    )}&${companyParam}`;

    const finderData = await fetchHunterJson<{
      email?: string | null;
      first_name?: string | null;
      last_name?: string | null;
      position?: string | null;
      score?: number | null;
      linkedin_url?: string | null;
      phone_number?: string | null;
    }>(finderUrl, apiKey);

    if (
      typeof finderData.email === "string" &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(finderData.email.trim()) &&
      !isExcludedEmail(finderData.email.trim())
    ) {
      return {
        email: finderData.email.trim().toLowerCase(),
        firstName: finderData.first_name?.trim() || null,
        lastName: finderData.last_name?.trim() || null,
        position: finderData.position?.trim() || null,
        confidence:
          typeof finderData.score === "number" ? finderData.score : 80,
        linkedinUrl: isValidDirectLinkedInProfileUrl(finderData.linkedin_url),
        phone: normalizeHunterPhone(finderData.phone_number),
        source: "hunter_email_finder",
      };
    }
  }

  // Step 2: Company Name + Designation Lookup (GET /v2/domain-search)
  const isHrTarget = /\b(hr|human\s*resources|talent|recruit|people)\b/i.test(
    params.targetDesignation || ""
  );
  const department = isHrTarget ? "hr" : "executive,management";
  const seniority = isHrTarget ? "executive,senior" : "executive";

  const filteredUrl = `https://api.hunter.io/v2/domain-search?${companyParam}&type=personal&department=${encodeURIComponent(
    department
  )}&seniority=${encodeURIComponent(seniority)}&limit=10`;

  let domainData = await fetchHunterJson<{
    domain?: string | null;
    emails?: HunterEmailItem[];
  }>(filteredUrl, apiKey);

  let rawEmails = Array.isArray(domainData.emails) ? domainData.emails : [];

  // Fallback if filtered query returned 0 emails
  if (rawEmails.length === 0) {
    const fallbackUrl = `https://api.hunter.io/v2/domain-search?${companyParam}&type=personal&limit=10`;
    domainData = await fetchHunterJson<{
      domain?: string | null;
      emails?: HunterEmailItem[];
    }>(fallbackUrl, apiKey);
    rawEmails = Array.isArray(domainData.emails) ? domainData.emails : [];
  }

  const resolvedDomain =
    cleanDomain ||
    (typeof domainData.domain === "string" && domainData.domain.trim()
      ? domainData.domain.trim().replace(/^www\./i, "")
      : null);

  const validCandidates = rawEmails.filter(
    (item) =>
      typeof item.value === "string" &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.value.trim()) &&
      !isExcludedEmail(item.value.trim())
  );

  let email: string | null = null;
  let firstName: string | null = null;
  let lastName: string | null = null;
  let position: string | null = null;
  let confidence = 70;
  let linkedinUrl: string | null = null;
  let phone: string | null = null;

  if (validCandidates.length > 0) {
    validCandidates.sort(
      (a, b) =>
        scoreDomainSearchEmail(b, params.targetDesignation) -
        scoreDomainSearchEmail(a, params.targetDesignation)
    );
    const best = validCandidates[0];
    email = best.value!.trim().toLowerCase();
    firstName = best.first_name?.trim() || null;
    lastName = best.last_name?.trim() || null;
    position = best.position?.trim() || null;
    confidence = typeof best.confidence === "number" ? best.confidence : 70;
    linkedinUrl = isValidDirectLinkedInProfileUrl(best.linkedin);
    phone = normalizeHunterPhone(best.phone_number);
  }

  // Step 3: Company Phone Enrichment fallback via GET /v2/companies/find?domain=<domain>
  if (!phone && resolvedDomain) {
    try {
      const companyData = await fetchHunterJson<{
        phone?: string | null;
        phone_number?: string | null;
        site?: { phoneNumbers?: string[] } | null;
      }>(
        `https://api.hunter.io/v2/companies/find?domain=${encodeURIComponent(
          resolvedDomain
        )}`,
        apiKey
      );
      const rawCompanyPhone =
        companyData.phone ||
        companyData.phone_number ||
        (Array.isArray(companyData.site?.phoneNumbers)
          ? companyData.site?.phoneNumbers[0]
          : null);
      phone = normalizeHunterPhone(rawCompanyPhone);
    } catch {
      // Non-fatal: Company Enrichment endpoint may not be included in all Hunter plans
    }
  }

  if (!email && !phone) {
    return null;
  }

  return {
    email,
    firstName,
    lastName,
    position,
    confidence,
    linkedinUrl,
    phone,
    source: email ? "hunter_domain_search" : "hunter_company_find",
  };
}
