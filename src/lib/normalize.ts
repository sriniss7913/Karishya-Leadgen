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

/**
 * Formats a phone number into clean digits for https://wa.me/<number>.
 * Assumes Indian 10-digit numbers need +91 prefix when no country code is present.
 */
export function formatWhatsAppNumber(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith("0") && /^0[6-9]/.test(digits)) {
    return `91${digits.slice(1)}`;
  }
  return digits;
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
    : `${companyName} HR OR "Talent Acquisition"`;
  return `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(query)}`;
}
