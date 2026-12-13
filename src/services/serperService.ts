import { normalizeCompanyName, normalizeIndianPhone } from "@/lib/normalize";

export interface SerperEnrichResult {
  phone: string | null;
  email: string | null;
  website: string | null;
  source: "serper_places" | "serper_search";
}

interface SerperPlaceItem {
  title?: string;
  address?: string;
  phoneNumber?: string;
  website?: string;
}

interface SerperOrganicItem {
  title?: string;
  link?: string;
  snippet?: string;
}

const EXCLUDED_EMAIL_DOMAINS = new Set([
  "example.com",
  "sentry.io",
  "wixpress.com",
  "schema.org",
  "w3.org",
  "naukri.com",
  "indeed.com",
  "shine.com",
  "linkedin.com",
]);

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

function extractRootDomain(urlOrDomain?: string | null): string | null {
  if (!urlOrDomain || typeof urlOrDomain !== "string") return null;
  try {
    const u = new URL(
      urlOrDomain.startsWith("http")
        ? urlOrDomain.trim()
        : `https://${urlOrDomain.trim()}`
    );
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const parts = host.split(".").filter(Boolean);
    return parts.length >= 2 ? parts.slice(-2).join(".") : host || null;
  } catch {
    return null;
  }
}

async function postSerperJson<T>(
  endpoint: "places" | "search",
  apiKey: string,
  payload: Record<string, unknown>
): Promise<T> {
  const res = await fetch(`https://google.serper.dev/${endpoint}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-KEY": apiKey.trim(),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      (typeof data.message === "string" && data.message) ||
      (typeof data.error === "string" && data.error) ||
      `Serper.dev API returned HTTP ${res.status}`;
    throw new Error(errMsg);
  }
  return data as T;
}

function extractValidEmailsFromText(
  text: string,
  preferredRootDomain?: string | null
): string[] {
  const matches = text.match(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
  );
  if (!matches) return [];

  const unique = Array.from(new Set(matches.map((m) => m.toLowerCase().trim())));
  const filtered = unique.filter((email) => {
    const [local, domain] = email.split("@");
    if (!local || !domain) return false;
    if (EXCLUDED_EMAIL_LOCALS.has(local)) return false;
    if (EXCLUDED_EMAIL_DOMAINS.has(domain)) return false;
    if (/\.(png|jpg|jpeg|svg|webp|gif)$/i.test(domain)) return false;
    return true;
  });

  if (preferredRootDomain) {
    filtered.sort((a, b) => {
      const aMatch = a.endsWith(preferredRootDomain) ? 1 : 0;
      const bMatch = b.endsWith(preferredRootDomain) ? 1 : 0;
      return bMatch - aMatch;
    });
  }

  return filtered;
}

function extractFirstIndianPhoneFromText(text: string): string | null {
  const candidates = text.match(
    /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}|(?:\+91[\s-]?|0)\d{2,4}[\s-]?\d{6,8}/g
  );
  if (!candidates) return null;
  for (const raw of candidates) {
    const normalized = normalizeIndianPhone(raw);
    if (normalized) return normalized.formatted;
  }
  return null;
}

export async function enrichWithSerper(params: {
  apiKey: string;
  companyName: string;
  city?: string | null;
  domain?: string | null;
  website?: string | null;
}): Promise<SerperEnrichResult | null> {
  const apiKey = params.apiKey.trim();
  const companyName = params.companyName.trim();
  const city = params.city?.trim() || "India";
  const normTarget = normalizeCompanyName(companyName);
  const targetRootDomain = extractRootDomain(params.domain || params.website);

  let foundPhone: string | null = null;
  let foundEmail: string | null = null;
  let foundWebsite: string | null = params.website?.trim() || null;
  let source: "serper_places" | "serper_search" = "serper_places";

  // Step 1: Serper Google Places lookup for Indian SME phone & website
  try {
    const placesData = await postSerperJson<{ places?: SerperPlaceItem[] }>(
      "places",
      apiKey,
      {
        q: `${companyName} ${city}`,
        gl: "in",
      }
    );

    const places = Array.isArray(placesData.places) ? placesData.places : [];
    for (const place of places.slice(0, 5)) {
      const placeRoot = extractRootDomain(place.website);
      const normTitle = normalizeCompanyName(place.title || "");

      const domainMatches = Boolean(
        targetRootDomain && placeRoot && targetRootDomain === placeRoot
      );
      const nameMatches = Boolean(
        normTitle &&
          normTarget &&
          (normTitle === normTarget ||
            normTitle.includes(normTarget) ||
            normTarget.includes(normTitle))
      );

      if (!domainMatches && !nameMatches) continue;

      if (place.website && !foundWebsite) {
        foundWebsite = place.website.trim();
      }

      if (place.phoneNumber && !foundPhone) {
        const validPhone = normalizeIndianPhone(place.phoneNumber);
        if (validPhone) {
          foundPhone = validPhone.formatted;
        }
      }

      if (foundPhone) break;
    }
  } catch (err) {
    console.warn("[Serper] Places lookup failed:", err);
  }

  // Step 2: Serper Google Web Search for +91 mobile/WhatsApp and HR/Founder email
  if (!foundPhone || !foundEmail) {
    const cityClause = city.toLowerCase() !== "india" ? `"${city}" ` : "";
    const searchQuery = `"${companyName}" ${cityClause}(HR OR "Talent Acquisition" OR Founder OR CEO OR contact) ("+91" OR email OR "@")`;

    const searchData = await postSerperJson<{
      knowledgeGraph?: { phoneNumber?: string; website?: string };
      organic?: SerperOrganicItem[];
    }>("search", apiKey, {
      q: searchQuery,
      gl: "in",
      num: 10,
    });

    if (searchData.knowledgeGraph?.website && !foundWebsite) {
      foundWebsite = searchData.knowledgeGraph.website.trim();
    }
    if (searchData.knowledgeGraph?.phoneNumber && !foundPhone) {
      const kgPhone = normalizeIndianPhone(searchData.knowledgeGraph.phoneNumber);
      if (kgPhone) {
        foundPhone = kgPhone.formatted;
        source = "serper_search";
      }
    }

    const effectiveRoot = targetRootDomain || extractRootDomain(foundWebsite);
    const organic = Array.isArray(searchData.organic) ? searchData.organic : [];

    for (const item of organic) {
      const combined = `${item.title || ""} ${item.snippet || ""}`;
      if (!foundPhone) {
        const p = extractFirstIndianPhoneFromText(combined);
        if (p) {
          foundPhone = p;
          source = "serper_search";
        }
      }
      if (!foundEmail) {
        const emails = extractValidEmailsFromText(combined, effectiveRoot);
        if (emails.length > 0) {
          foundEmail = emails[0];
          source = "serper_search";
        }
      }
      if (foundPhone && foundEmail) break;
    }
  }

  if (!foundPhone && !foundEmail) {
    return null;
  }

  return {
    phone: foundPhone,
    email: foundEmail,
    website: foundWebsite,
    source,
  };
}
