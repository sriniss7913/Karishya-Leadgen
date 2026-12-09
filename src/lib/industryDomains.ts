import {
  DOMAIN_ROLE_EXPANSIONS,
  resolveExpansionDomainKey,
} from "@/config/domainRoleExpansions";

export const CANONICAL_INDUSTRY_DOMAINS = [
  "IT & Software",
  "FinTech & Banking",
  "Healthcare & Pharma",
  "Manufacturing & Engineering",
  "E-Commerce & Retail",
  "SaaS & Cloud",
  "Logistics & Supply Chain",
  "Digital Marketing & Media",
  "EdTech & Education",
  "Real Estate & Construction",
  "Consulting & Legal",
  "Telecom & Semiconductors",
  "Energy & Renewables",
  "Corporate & Operations",
] as const;

export type IndustryDomain = (typeof CANONICAL_INDUSTRY_DOMAINS)[number];

export const DEFAULT_INDUSTRY_DOMAIN: IndustryDomain = "IT & Software";

const LEGACY_SYNONYMS_BY_DOMAIN: Partial<Record<IndustryDomain, string[]>> = {
  "FinTech & Banking": ["BFSI & FinTech"],
  "Manufacturing & Engineering": [
    "Manufacturing & Automotive",
    "Textiles & Apparel",
  ],
  "E-Commerce & Retail": ["Retail & E-Commerce"],
  "Real Estate & Construction": ["Construction & Real Estate"],
  "Energy & Renewables": ["Energy & Utilities"],
  "Corporate & Operations": ["Other"],
};

export function resolveCanonicalDomain(raw?: string | null): IndustryDomain {
  if (!raw || !raw.trim()) return "Corporate & Operations";
  const trimmed = raw.trim();
  const exact = CANONICAL_INDUSTRY_DOMAINS.find(
    (d) => d.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) return exact;

  for (const [canonical, aliases] of Object.entries(LEGACY_SYNONYMS_BY_DOMAIN)) {
    if (aliases?.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
      return canonical as IndustryDomain;
    }
  }

  if (/\bother\b/i.test(trimmed)) return "Corporate & Operations";

  const expanded = resolveExpansionDomainKey(trimmed);
  const matched = CANONICAL_INDUSTRY_DOMAINS.find((d) => d === expanded);
  return matched ?? "Corporate & Operations";
}

export function getDomainFilterValues(domain: string): string[] {
  const canonical = resolveCanonicalDomain(domain);
  const aliases = LEGACY_SYNONYMS_BY_DOMAIN[canonical] ?? [];
  return Array.from(new Set([canonical, ...aliases]));
}

export function getDomainSearchKeywords(domain: IndustryDomain): string[] {
  return (
    DOMAIN_ROLE_EXPANSIONS[domain] ??
    DOMAIN_ROLE_EXPANSIONS["IT & Software"]
  ).slice(0, 8);
}

/**
 * Zero-token static B2B outreach template loaded immediately when opening a lead
 * drawer without incurring any Gemini API cost.
 */
export function buildStaticOutreachTemplate(params: {
  companyName: string;
  industryDomain?: string | null;
  jobTitle?: string | null;
  contactName?: string | null;
}): string {
  const greeting = params.contactName?.trim()
    ? `Hi ${params.contactName.trim().split(" ")[0]},`
    : "Hello,";
  const domainLabel =
    params.industryDomain && params.industryDomain !== "Corporate & Operations"
      ? `${params.industryDomain} `
      : "";
  const roleClause = params.jobTitle?.trim()
    ? ` for ${params.jobTitle.trim()}`
    : "";

  return `${greeting} I noticed ${params.companyName} is actively hiring${roleClause}. We maintain a pre-vetted pipeline of ${domainLabel}candidates ready for quick interviews in India. Would you be open to reviewing 2–3 shortlisted profiles this week?`;
}
