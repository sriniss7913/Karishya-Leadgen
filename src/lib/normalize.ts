const LEGAL_SUFFIX_REGEX =
  /\b(private\s+limited|pvt\.?\s*ltd\.?|limited|ltd\.?|incorporated|inc\.?|llc|llp|plc|corp\.?|corporation|gmbh|co\.?)\b/gi;

const CONSULTANCY_PATTERN =
  /\b(consultan(cy|cies|ts?)|staffing|recruitment|recruiting|placement|manpower|headhunt(er|ing)|talent\s*(solutions|partners|services|hub)|hr\s*(solutions|services|consultancy|consultants)|executive\s*search|job\s*consultancy|career\s*solutions)\b/i;

const URGENCY_KEYWORDS_REGEX =
  /\b(immediate|urgent|walk-?in|asap|multiple\s*openings|hiring\s*fast|joining\s*bonus|early\s*joiner|0-15\s*days|within\s*15\s*days)\b/i;

/**
 * Normalizes a company name for deduplication by lowercasing,
 * stripping legal entity suffixes (Pvt Ltd, Ltd, Inc, etc.), and normalizing whitespace.
 */
export function normalizeCompanyName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[.,'"`()[\]{}]/g, " ")
    .replace(LEGAL_SUFFIX_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length > 0) {
    return cleaned;
  }

  return name.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Deterministic fallback check for recruitment/staffing consultancies.
 */
export function isLikelyConsultancy(
  companyName: string,
  industry?: string | null
): boolean {
  const target = `${companyName} ${industry ?? ""}`.trim();
  return CONSULTANCY_PATTERN.test(target);
}

/**
 * Checks if urgency cues exist across job signals.
 */
export function hasUrgencySignal(signals: string[]): boolean {
  return signals.some((s) => s.trim().length > 0 && URGENCY_KEYWORDS_REGEX.test(s));
}

/**
 * Calculates B2B lead score (1..100):
 * +30 base
 * +20 per additional open role
 * +25 if urgency keywords exist
 * +25 if direct HR contact (email or phone/WhatsApp) is found
 */
export function calculateLeadScore(params: {
  openRoleCount: number;
  hasUrgency: boolean;
  hasDirectContact: boolean;
}): number {
  const base = 30;
  const extraRoles = Math.max(0, params.openRoleCount - 1) * 20;
  const urgencyBonus = params.hasUrgency ? 25 : 0;
  const contactBonus = params.hasDirectContact ? 25 : 0;

  return Math.max(1, Math.min(100, base + extraRoles + urgencyBonus + contactBonus));
}

const INDIAN_STD_2DIGIT = new Set(["11", "20", "22", "33", "40", "44", "79", "80"]);
const INDIAN_STD_3_4DIGIT_PREFIXES = [
  "120", "124", "135", "141", "145", "161", "172", "175", "181", "183",
  "212", "213", "217", "233", "240", "241", "250", "251", "253", "257", "260", "261", "265", "278", "281",
  "326", "341", "342", "353", "361", "373", "381",
  "413", "416", "421", "422", "424", "427", "431", "452", "462", "471", "474", "481", "484", "487", "495",
  "512", "522", "532", "542", "551", "562", "581", "591",
  "612", "621", "651", "657", "661", "671", "674", "680",
  "712", "721", "724", "731", "751", "755", "761", "771", "788",
  "816", "820", "821", "824", "831", "836", "861", "863", "866", "870", "877", "883", "891",
];

const BLOCKED_NANP_AREA_CODES = new Set([
  "604", "832", "650", "415", "408", "212", "312", "469", "512", "646", "647",
  "713", "778", "905", "917", "929", "972", "800", "888", "877", "866", "855", "844", "833",
]);

export interface NormalizedIndianPhone {
  formatted: string;
  digits10: string;
  isWhatsAppLikely: boolean;
  type: "mobile" | "landline";
}

/**
 * Validates and normalizes Indian mobile & STD landline numbers while rejecting:
 * - repeated-digit dummy numbers (8000000000, 8999999999, 9999999999, etc.)
 * - toll-free prefixes (1800..., 1860..., 800...)
 * - non-Indian area codes / country codes (604..., 832..., +1..., +44...)
 */
export function normalizeIndianPhone(
  rawPhone: string | null | undefined
): NormalizedIndianPhone | null {
  if (!rawPhone || typeof rawPhone !== "string") return null;
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  // Reject explicit non-Indian international prefixes (e.g. +1, +44, +65, 001, 011)
  if (/^\+(?!91(?:\D|$))/.test(trimmed) || /^00(?!91)/.test(trimmed)) {
    return null;
  }

  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13) return null;

  // Reject explicit toll-free or North American 1-xxx numbers
  if (
    /^(?:91)?0?1800/.test(digits) ||
    /^(?:91)?0?1860/.test(digits) ||
    /^(?:91)?0?800/.test(digits) ||
    (digits.length === 11 && digits.startsWith("1"))
  ) {
    return null;
  }

  // Extract 10-digit national significant number
  let core10: string | null = null;
  if (digits.length === 10) {
    core10 = digits;
  } else if (digits.length === 11 && digits.startsWith("0")) {
    core10 = digits.slice(1);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    core10 = digits.slice(2);
  } else if (digits.length === 13 && digits.startsWith("910")) {
    core10 = digits.slice(3);
  }

  if (!core10 || core10.length !== 10) return null;

  // Reject repeated-digit dummy numbers (7+ consecutive identical digits, or 8+ identical overall)
  if (/(\d)\1{6,}/.test(digits) || /(\d)\1{6,}/.test(core10)) {
    return null;
  }
  const uniqueDigitsCount = new Set(core10.split("")).size;
  if (uniqueDigitsCount <= 2) {
    return null;
  }
  if (
    core10 === "1234567890" ||
    core10 === "0123456789" ||
    core10 === "9876543210"
  ) {
    return null;
  }

  // Reject toll-free 800/860 and blocked non-Indian area codes (604, 832, etc.)
  const prefix3 = core10.slice(0, 3);
  if (
    prefix3 === "800" ||
    prefix3 === "860" ||
    BLOCKED_NANP_AREA_CODES.has(prefix3)
  ) {
    return null;
  }

  // Indian 10-digit mobile number ([6-9]XXXXXXXXX) -> WhatsApp likely
  if (/^[6-9]\d{9}$/.test(core10)) {
    return {
      formatted: `+91 ${core10.slice(0, 5)} ${core10.slice(5)}`,
      digits10: core10,
      isWhatsAppLikely: true,
      type: "mobile",
    };
  }

  // Indian 2-digit metro STD landline (e.g. 044-28151234, +91 80 41234567)
  const std2 = core10.slice(0, 2);
  if (INDIAN_STD_2DIGIT.has(std2) && /^[2-6]\d{7}$/.test(core10.slice(2))) {
    return {
      formatted: `+91 ${std2} ${core10.slice(2)}`,
      digits10: core10,
      isWhatsAppLikely: false,
      type: "landline",
    };
  }

  // Indian 3-digit STD landline (e.g. 0422-2345678 -> core10 starts with 422)
  const matchedStd3 = INDIAN_STD_3_4DIGIT_PREFIXES.find((p) =>
    core10.startsWith(p)
  );
  if (matchedStd3) {
    const local = core10.slice(matchedStd3.length);
    if (/^[2-6]\d{5,6}$/.test(local)) {
      return {
        formatted: `+91 ${matchedStd3} ${local}`,
        digits10: core10,
        isWhatsAppLikely: false,
        type: "landline",
      };
    }
  }

  return null;
}

/**
 * Formats a phone number into clean digits for https://wa.me/<number>.
 * Rejects dummy, toll-free, non-Indian, and non-mobile landline numbers.
 */
export function formatWhatsAppNumber(rawPhone: string): string {
  const normalized = normalizeIndianPhone(rawPhone);
  if (normalized) {
    return normalized.isWhatsAppLikely ? `91${normalized.digits10}` : "";
  }
  return "";
}

/**
 * Creates a safe Google X-Ray / LinkedIn people search URL for senior leaders
 * when no verified direct profile URL exists.
 */
export function buildSeniorLeaderLinkedInSearchUrl(companyName: string): string {
  const query = `site:linkedin.com/in "${companyName}" (CEO OR Founder OR Owner OR "Head of Recruitment" OR "Talent Acquisition Head" OR "HR Head")`;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/**
 * Creates a safe LinkedIn people search URL as fallback when a direct profile URL is unavailable.
 */
export function buildLinkedInPeopleSearchUrl(
  companyName: string,
  personName?: string | null
): string {
  const query = personName
    ? `${personName} ${companyName}`
    : `${companyName} CEO OR Founder OR Head of Recruitment`;
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(query)}`;
}

const DIRECT_LINKEDIN_PROFILE_REGEX =
  /^https:\/\/(?:(?:www|in)\.)?linkedin\.com\/in\/([a-zA-Z0-9_%-]+)\/?$/i;

const PLACEHOLDER_LINKEDIN_SLUGS = new Set([
  "john-doe",
  "jane-doe",
  "example",
  "sample",
  "username",
  "user",
  "profile",
  "slug",
  "linkedin",
  "unknown",
  "null",
  "undefined",
  "name",
  "firstname-lastname",
]);

/**
 * Validates that a LinkedIn profile URL matches the strict direct /in/<slug> format
 * and is not a guessed placeholder slug.
 */
export function isValidDirectLinkedInProfileUrl(
  rawUrl: string | null | undefined
): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const cleaned = rawUrl.trim().split("?")[0].split("#")[0].replace(/\/+$/, "");
  const normalized = cleaned.replace(/^http:\/\//i, "https://");
  const match = normalized.match(DIRECT_LINKEDIN_PROFILE_REGEX);
  if (!match) return null;
  const slug = match[1].toLowerCase();
  if (slug.length < 3 || PLACEHOLDER_LINKEDIN_SLUGS.has(slug)) return null;
  return normalized.startsWith("https://linkedin.com")
    ? normalized.replace(/^https:\/\/linkedin\.com/i, "https://www.linkedin.com")
    : normalized;
}

export const SME_SIZE_LABELS = [
  "1-50",
  "51-200",
  "201-500",
  "501-1000",
  "1001-3000",
] as const;

export type SmeSizeLabel = (typeof SME_SIZE_LABELS)[number];

export function bucketEmployeeCount(count: number): {
  companySizeLabel: SmeSizeLabel | "3000+";
  isEnterpriseOver3000: boolean;
} {
  if (count > 3000) {
    return { companySizeLabel: "3000+", isEnterpriseOver3000: true };
  }
  if (count <= 50) return { companySizeLabel: "1-50", isEnterpriseOver3000: false };
  if (count <= 200) return { companySizeLabel: "51-200", isEnterpriseOver3000: false };
  if (count <= 500) return { companySizeLabel: "201-500", isEnterpriseOver3000: false };
  if (count <= 1000) return { companySizeLabel: "501-1000", isEnterpriseOver3000: false };
  return { companySizeLabel: "1001-3000", isEnterpriseOver3000: false };
}

/**
 * Parses employee size strings (e.g. "10,000+ employees", "501-1000", "250") into
 * numeric upper/representative count and canonical SME bucket.
 */
export function parseEmployeeCountAndLabel(
  rawSize?: string | number | null
): {
  employeeCount: number | null;
  companySizeLabel: string | null;
  isEnterpriseOver3000: boolean;
} {
  if (typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize > 0) {
    const count = Math.round(rawSize);
    const bucket = bucketEmployeeCount(count);
    return {
      employeeCount: count,
      companySizeLabel: bucket.companySizeLabel,
      isEnterpriseOver3000: bucket.isEnterpriseOver3000,
    };
  }

  if (!rawSize || typeof rawSize !== "string") {
    return { employeeCount: null, companySizeLabel: null, isEnterpriseOver3000: false };
  }

  const clean = rawSize.replace(/,/g, "").trim();
  if (!clean) {
    return { employeeCount: null, companySizeLabel: null, isEnterpriseOver3000: false };
  }

  const rangeMatch = clean.match(/(\d{1,7})\s*[-–to]+\s*(\d{1,7})/i);
  if (rangeMatch) {
    const min = Number.parseInt(rangeMatch[1], 10);
    const max = Number.parseInt(rangeMatch[2], 10);
    if (Number.isFinite(min) && Number.isFinite(max) && max > 0) {
      if (min >= 3000 || max > 3000) {
        return {
          employeeCount: max,
          companySizeLabel: "3000+",
          isEnterpriseOver3000: true,
        };
      }
      const bucket = bucketEmployeeCount(max);
      return {
        employeeCount: max,
        companySizeLabel: bucket.companySizeLabel,
        isEnterpriseOver3000: false,
      };
    }
  }

  const singleMatch = clean.match(/(\d{1,7})\s*\+?/);
  if (singleMatch) {
    const num = Number.parseInt(singleMatch[1], 10);
    if (Number.isFinite(num) && num > 0) {
      const hasPlus = clean.includes("+");
      if (num > 3000 || (hasPlus && num >= 3000)) {
        return {
          employeeCount: num,
          companySizeLabel: "3000+",
          isEnterpriseOver3000: true,
        };
      }
      const bucket = bucketEmployeeCount(num);
      return {
        employeeCount: num,
        companySizeLabel: bucket.companySizeLabel,
        isEnterpriseOver3000: bucket.isEnterpriseOver3000,
      };
    }
  }

  return { employeeCount: null, companySizeLabel: null, isEnterpriseOver3000: false };
}

const KNOWN_LARGE_ENTERPRISE_NAMES = new Set([
  "tcs",
  "tata consultancy services",
  "infosys",
  "wipro",
  "cognizant",
  "cognizant technology solutions",
  "accenture",
  "amazon",
  "amazon development centre",
  "amazon web services",
  "google",
  "capgemini",
  "hcl",
  "hcltech",
  "hcl technologies",
  "tech mahindra",
  "deloitte",
  "pwc",
  "pricewaterhousecoopers",
  "ey",
  "ernst & young",
  "ernst young",
  "kpmg",
  "ibm",
  "microsoft",
  "oracle",
  "sap",
  "ltimindtree",
  "larsen & toubro",
  "larsen toubro",
  "genpact",
  "mphasis",
  "ntt data",
  "flipkart",
  "walmart",
  "jpmorgan",
  "jpmorgan chase",
  "jp morgan",
  "goldman sachs",
  "morgan stanley",
  "hdfc bank",
  "icici bank",
  "axis bank",
  "state bank of india",
  "reliance industries",
  "bharti airtel",
  "cisco",
  "intel",
  "nvidia",
  "qualcomm",
  "adobe",
  "salesforce",
  "siemens",
  "robert bosch",
  "honeywell",
]);

const KNOWN_ENTERPRISE_REGEX =
  /\b(tata\s+consultancy\s+services|tcs|infosys|wipro|cognizant|accenture|amazon|google|capgemini|hcltech|hcl\s+technologies|tech\s+mahindra|deloitte|pricewaterhousecoopers|pwc|ernst\s*(?:&|and)?\s*young|kpmg|ltimindtree|larsen\s*(?:&|and)?\s*toubro|ibm|microsoft|oracle)\b/i;

export function isKnownLargeEnterprise(
  companyName: string,
  rawSize?: string | number | null
): {
  rejected: boolean;
  employeeCount: number | null;
  companySizeLabel: string | null;
  reason?: string;
} {
  const parsed = parseEmployeeCountAndLabel(rawSize);
  const norm = normalizeCompanyName(companyName);

  if (
    KNOWN_LARGE_ENTERPRISE_NAMES.has(norm) ||
    KNOWN_ENTERPRISE_REGEX.test(companyName)
  ) {
    return {
      rejected: true,
      employeeCount: parsed.employeeCount ?? 5000,
      companySizeLabel: "3000+",
      reason: "Known MNC / Enterprise (>= 3,000 employees)",
    };
  }

  if (parsed.isEnterpriseOver3000) {
    return {
      rejected: true,
      employeeCount: parsed.employeeCount,
      companySizeLabel: "3000+",
      reason: `Enterprise > 3,000 employees (${parsed.employeeCount ?? "3000+"})`,
    };
  }

  return {
    rejected: false,
    employeeCount: parsed.employeeCount,
    companySizeLabel: parsed.companySizeLabel,
  };
}

const DISALLOWED_ROLE_KEYWORDS =
  /\b(intern|trainee|apprentice|student|fresher|software\s+engineer|developer|programmer|qa\s+engineer|devops|architect|data\s+analyst|business\s+analyst|sales\s+executive|account\s+executive|customer\s+support|hr\s+executive|talent\s+acquisition\s+(?:executive|specialist|coordinator)|technical\s+recruiter|it\s+recruiter|recruitment\s+executive|junior\s+hr|hr\s+coordinator|hr\s+assistant|candidate|engineering\s+manager|project\s+manager|product\s+manager|delivery\s+manager|sales\s+manager)\b/i;

const ALLOWED_SENIOR_ROLE_KEYWORDS =
  /\b(ceo|chief\s+executive\s+officer|founder|co-?founder|owner|proprietor|managing\s+director|director|vp\s+(?:of\s+)?hr|vice\s+president\s+(?:of\s+)?hr|head\s+of\s+hr|hr\s+head|head\s+of\s+(?:human\s+resources|recruitment|recruiting|talent\s+acquisition|people)|talent\s+acquisition\s+(?:head|manager)|ta\s+(?:head|manager)|hr\s+manager|human\s+resources\s+manager|chro|chief\s+people\s+officer|chief\s+human\s+resources\s+officer)\b/i;

/**
 * Strictly accepts only senior C-Suite / Founder / Owner / Head of HR / Recruitment / HR Manager titles.
 * Rejects individual contributors, engineers, interns, junior HR/recruiters, and unrelated staff.
 */
export function isAllowedSeniorDecisionMaker(
  designation: string | null | undefined
): boolean {
  if (!designation || typeof designation !== "string") return false;
  const clean = designation.trim();
  if (!clean) return false;
  if (DISALLOWED_ROLE_KEYWORDS.test(clean) && !/\b(ceo|founder|co-?founder|owner|managing\s+director|vp\s+hr|head\s+of\s+(?:hr|recruitment|talent\s+acquisition)|hr\s+head|chro)\b/i.test(clean)) {
    return false;
  }
  return ALLOWED_SENIOR_ROLE_KEYWORDS.test(clean);
}
