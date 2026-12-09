export const CANONICAL_INDUSTRY_DOMAINS = [
  "IT & Software",
  "Manufacturing & Automotive",
  "Logistics & Supply Chain",
  "Healthcare & Pharma",
  "BFSI & FinTech",
  "Construction & Real Estate",
  "Retail & E-Commerce",
  "Textiles & Apparel",
  "Energy & Utilities",
  "Other",
] as const;

export type IndustryDomain = (typeof CANONICAL_INDUSTRY_DOMAINS)[number];

export const DEFAULT_INDUSTRY_DOMAIN: IndustryDomain = "IT & Software";

const DOMAIN_ALIASES: Array<{ domain: IndustryDomain; pattern: RegExp }> = [
  {
    domain: "IT & Software",
    pattern: /\b(it|software|saas|tech|cloud|ai|cyber|digital|developer|engineering\s*services|erp|bpo|kpo|analytics)\b/i,
  },
  {
    domain: "Manufacturing & Automotive",
    pattern: /\b(manufactur|auto(motive)?|machin|cnc|industrial|factory|plant|tooling|ev|oem|electro|semi-?conductor|aerospace|defence)\b/i,
  },
  {
    domain: "Logistics & Supply Chain",
    pattern: /\b(logistics|supply\s*chain|freight|shipping|warehouse|fleet|3pl|courier|cargo|transport|distribution|import|export)\b/i,
  },
  {
    domain: "Healthcare & Pharma",
    pattern: /\b(health(care)?|pharma|hospital|clinic|medical|biotech|diagnostic|lifescience|life\s*sciences|medtech)\b/i,
  },
  {
    domain: "BFSI & FinTech",
    pattern: /\b(bfsi|fintech|bank|finance|financial|insurance|nbfc|payments?|lending|wealth|capital|broking|audit)\b/i,
  },
  {
    domain: "Construction & Real Estate",
    pattern: /\b(construct|real\s*estate|infra(structure)?|civil|architect|property|builder|epc|housing|interior)\b/i,
  },
  {
    domain: "Retail & E-Commerce",
    pattern: /\b(retail|e-?commerce|d2c|fmcg|consumer|store|merchandising|marketplace|grocery)\b/i,
  },
  {
    domain: "Textiles & Apparel",
    pattern: /\b(textile|apparel|garment|fashion|spinning|weaving|knitwear|fabric|leather|footwear)\b/i,
  },
  {
    domain: "Energy & Utilities",
    pattern: /\b(energy|power|solar|renewable|wind|oil|gas|utilit|water|ev\s*charging|battery|grid)\b/i,
  },
];

export function resolveCanonicalDomain(raw?: string | null): IndustryDomain {
  if (!raw) return "Other";
  const trimmed = raw.trim();
  const exact = CANONICAL_INDUSTRY_DOMAINS.find(
    (d) => d.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) return exact;

  for (const entry of DOMAIN_ALIASES) {
    if (entry.pattern.test(trimmed)) {
      return entry.domain;
    }
  }
  return "Other";
}

const DOMAIN_SEARCH_KEYWORDS: Record<IndustryDomain, string[]> = {
  "IT & Software": ["Software", "SaaS IT", "Technology"],
  "Manufacturing & Automotive": ["Manufacturing", "Automotive", "Production Plant"],
  "Logistics & Supply Chain": ["Logistics", "Supply Chain", "Warehouse"],
  "Healthcare & Pharma": ["Healthcare", "Pharma", "Hospital Medical"],
  "BFSI & FinTech": ["FinTech", "Banking Finance", "Insurance"],
  "Construction & Real Estate": ["Construction", "Real Estate", "Infrastructure"],
  "Retail & E-Commerce": ["Retail", "Ecommerce", "FMCG"],
  "Textiles & Apparel": ["Textiles", "Apparel", "Garments"],
  "Energy & Utilities": ["Renewable Energy", "Power Utilities", "Solar"],
  Other: ["Hiring", "Operations", "Corporate"],
};

export function getDomainSearchKeywords(domain: IndustryDomain): string[] {
  return DOMAIN_SEARCH_KEYWORDS[domain] ?? DOMAIN_SEARCH_KEYWORDS.Other;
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
    params.industryDomain && params.industryDomain !== "Other"
      ? `${params.industryDomain} `
      : "";
  const roleClause = params.jobTitle?.trim()
    ? ` for ${params.jobTitle.trim()}`
    : "";

  return `${greeting} noticed ${params.companyName} is actively hiring${roleClause}. Our ${domainLabel}recruitment desk maintains a pre-vetted talent bench ready for fast interviews. Would you be open to a quick 10-minute call this week to see how we can help close these openings faster?`;
}
