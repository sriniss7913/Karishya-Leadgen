import { GoogleGenAI } from "@google/genai";
import {
  isAllowedSeniorDecisionMaker,
  isValidDirectLinkedInProfileUrl,
  normalizeIndianPhone,
} from "@/lib/normalize";
import { recordApiUsage, recordAppLog } from "@/lib/telemetry";

/**
 * Model routing constants:
 * - Fast classification, extraction & Google Search grounding -> gemini-3.5-flash-lite
 * - Final B2B outreach pitch generation -> gemini-3.8-flash
 */
export const GEMINI_FAST_MODEL = "gemini-3.5-flash-lite" as const;
export const GEMINI_PITCH_MODEL = "gemini-3.8-flash" as const;

export interface GeminiGroundedContactPerson {
  fullName: string;
  designation: string;
  linkedinProfileUrl: string | null;
  email: string | null;
  phoneOrWhatsapp: string | null;
  sourceNote: string;
}

export interface GeminiGroundedCompanyResult {
  website: string | null;
  domain: string | null;
  companyLinkedinUrl?: string | null;
  companyPhone: string | null;
  contacts: GeminiGroundedContactPerson[];
  querySent?: string;
  webSearchQueries?: string[];
  groundingUrls?: string[];
  totalTokens?: number;
  estimatedUsd?: number;
  skipped: boolean;
  error?: string;
}

/**
 * Safely parses JSON returned inside free-form grounded text (strips markdown fences
 * and extracts outermost JSON object without combining googleSearch with responseMimeType).
 */
export function extractJsonFromGeminiText<T>(rawText: string): T | null {
  if (!rawText || typeof rawText !== "string") return null;

  const cleaned = rawText
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startObj = cleaned.indexOf("{");
    const endObj = cleaned.lastIndexOf("}");
    if (startObj !== -1 && endObj > startObj) {
      try {
        return JSON.parse(cleaned.slice(startObj, endObj + 1)) as T;
      } catch {
        // Fall through
      }
    }
    const startArr = cleaned.indexOf("[");
    const endArr = cleaned.lastIndexOf("]");
    if (startArr !== -1 && endArr > startArr) {
      try {
        return JSON.parse(cleaned.slice(startArr, endArr + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeDomainHost(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const url = raw.startsWith("http") ? raw : `https://${raw}`;
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

function normalizeLinkedinPersonUrl(
  raw: string | null | undefined,
  groundingUrls: string[]
): string | null {
  const validDirect = isValidDirectLinkedInProfileUrl(raw);
  if (!validDirect) return null;
  if (groundingUrls.length === 0) return null;

  const slug = validDirect.split("/in/")[1]?.toLowerCase() ?? "";
  const exactInChunks = groundingUrls.some((u) =>
    u.toLowerCase().includes(`/in/${slug}`)
  );
  const hasGroundedSearchResult = groundingUrls.some((u) =>
    /linkedin\.com|vertexaisearch\.cloud\.google\.com/i.test(u)
  );
  return exactInChunks || hasGroundedSearchResult ? validDirect : null;
}

/**
 * Step 3 Contact Discovery: Uses gemini-3.5-flash-lite with Google Search grounding
 * to uncover official website/domain, public +91 office/WhatsApp numbers, and up to
 * 2 HR / Talent Acquisition / Founder decision makers with LinkedIn URLs.
 */
export async function groundCompanyContactsWithGemini(params: {
  companyName: string;
  location?: string | null;
  domainHint?: string | null;
  openRoles?: string[];
  searchRunId?: string;
}): Promise<GeminiGroundedCompanyResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    return {
      website: null,
      domain: null,
      companyPhone: null,
      contacts: [],
      skipped: true,
      error: "GEMINI_API_KEY not configured",
    };
  }

  const locationHint = params.location?.trim() || "India";
  const rolesHint =
    params.openRoles && params.openRoles.length > 0
      ? params.openRoles.slice(0, 3).join(", ")
      : "open positions";

  const linkedInQuery = `site:linkedin.com/in "${params.companyName}" (CEO OR Founder OR Owner OR "Head of Recruitment" OR "Talent Acquisition Head" OR "HR Head")`;
  const contactQuery = `"${params.companyName}" "${locationHint}" HR contact OR careers email OR phone`;

  const prompt = `Use the Google Search tool right now to run real web searches for "${params.companyName}" (Location: ${locationHint}, Hiring for: ${rolesHint}${
    params.domainHint ? `, Known domain: ${params.domainHint}` : ""
  }).

Execute Google Searches equivalent to:
1. ${linkedInQuery}
2. ${contactQuery}

Extract ONLY real, publicly indexed results verified in Google Search grounding:
1. Official company website URL and clean domain name, plus any valid Indian (+91) HR/office mobile or landline number (NO 1800/1860 toll-free numbers, NO repeated dummy digits like 9999999999, NO US/non-Indian area codes).
2. Up to 2 SENIOR decision-makers ONLY working at "${params.companyName}" with one of these allowed titles: CEO, Chief Executive Officer, Founder, Co-Founder, Owner, Managing Director, Director, VP HR, Head of HR, HR Head, Head of Recruitment, Head of Talent Acquisition, Talent Acquisition Manager, or HR Manager.
   - STRICTLY REJECT individual contributors, software engineers, interns, trainees, junior HR executives, or general recruiters.
   - ONLY include "linkedinProfileUrl" if the exact "https://www.linkedin.com/in/..." URL literally appeared in the Google Search results. NEVER guess or fabricate a LinkedIn slug — return null if unverified.

Do NOT fabricate emails, phone numbers, or LinkedIn URLs. If unknown, return null.

Return ONLY a valid JSON block with this exact shape:
{
  "website": "https://example.com" | null,
  "domain": "example.com" | null,
  "companyLinkedinUrl": "https://www.linkedin.com/company/..." | null,
  "companyPhone": "+91..." | null,
  "contacts": [
    {
      "fullName": "Full Name",
      "designation": "CEO | Founder | Head of HR | Head of Recruitment | HR Manager",
      "linkedinProfileUrl": "https://www.linkedin.com/in/..." | null,
      "email": "name@company.com" | null,
      "phoneOrWhatsapp": "+91..." | null,
      "sourceNote": "Source summary"
    }
  ]
}`;

  const startedAt = Date.now();
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: GEMINI_FAST_MODEL,
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.1,
      },
    });

    const usage = response.usageMetadata;
    const tokensSent = usage?.promptTokenCount ?? 0;
    const tokensReceived =
      (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    const totalTokens = usage?.totalTokenCount ?? tokensSent + tokensReceived;

    const rawText = response.text || "";
    const parsed = extractJsonFromGeminiText<{
      website?: string | null;
      domain?: string | null;
      companyLinkedinUrl?: string | null;
      companyPhone?: string | null;
      contacts?: Array<{
        fullName?: string;
        designation?: string;
        linkedinProfileUrl?: string | null;
        email?: string | null;
        phoneOrWhatsapp?: string | null;
        sourceNote?: string;
      }>;
    }>(rawText);

    const groundingMeta = response.candidates?.[0]?.groundingMetadata as
      | {
          groundingChunks?: Array<{ web?: { uri?: string } }>;
          webSearchQueries?: string[];
        }
      | undefined;

    const groundingChunks = groundingMeta?.groundingChunks ?? [];
    const groundingUrls = Array.from(
      new Set(
        groundingChunks
          .map((c) => c.web?.uri)
          .filter((u): u is string => Boolean(u))
      )
    ).slice(0, 8);
    const webSearchQueries = Array.isArray(groundingMeta?.webSearchQueries)
      ? groundingMeta.webSearchQueries.filter(
          (q): q is string => typeof q === "string" && q.trim().length > 0
        )
      : [];
    const querySummary = `${linkedInQuery} | ${contactQuery}`;
    const estimatedUsd = tokensSent * 0.0000001 + tokensReceived * 0.0000004;

    const contacts: GeminiGroundedContactPerson[] = [];
    for (const c of parsed?.contacts ?? []) {
      const fullName = c.fullName?.trim();
      if (!fullName || fullName.length < 2) continue;
      const designation = c.designation?.trim() || "";
      if (!isAllowedSeniorDecisionMaker(designation)) {
        continue;
      }
      const email =
        typeof c.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())
          ? c.email.trim().toLowerCase()
          : null;
      const linkedinProfileUrl = normalizeLinkedinPersonUrl(
        c.linkedinProfileUrl,
        groundingUrls
      );
      const validPersonPhone = normalizeIndianPhone(c.phoneOrWhatsapp);

      contacts.push({
        fullName,
        designation,
        linkedinProfileUrl,
        email,
        phoneOrWhatsapp: validPersonPhone ? validPersonPhone.formatted : null,
        sourceNote:
          c.sourceNote?.trim() ||
          (groundingUrls.length > 0
            ? `Gemini Web Search (${groundingUrls[0]})`
            : "Gemini Web Search grounding"),
      });
    }

    const website =
      typeof parsed?.website === "string" && parsed.website.trim().startsWith("http")
        ? parsed.website.trim()
        : null;
    const domain =
      normalizeDomainHost(parsed?.domain) ?? normalizeDomainHost(website);
    const rawCompanyLi = parsed?.companyLinkedinUrl?.trim() || "";
    const companyLinkedinMatch = rawCompanyLi.match(
      /^https:\/\/(?:(?:www|in)\.)?linkedin\.com\/company\/([a-zA-Z0-9_%-]+)\/?$/i
    );
    const companyLinkedinUrl = companyLinkedinMatch
      ? `https://www.linkedin.com/company/${companyLinkedinMatch[1]}`
      : null;
    const validCompanyPhone = normalizeIndianPhone(parsed?.companyPhone);
    const companyPhone = validCompanyPhone ? validCompanyPhone.formatted : null;

    await recordApiUsage({
      provider: "gemini",
      operation: "gemini_web_grounding",
      modelOrActor: GEMINI_FAST_MODEL,
      status: "SUCCESS",
      tokensSent,
      tokensReceived,
      totalTokens,
      costUsd: estimatedUsd,
      unitsCount: contacts.length,
      durationMs: Date.now() - startedAt,
      searchRunId: params.searchRunId,
    });

    return {
      website,
      domain,
      companyLinkedinUrl,
      companyPhone,
      contacts: contacts.slice(0, 2),
      querySent: querySummary,
      webSearchQueries,
      groundingUrls,
      totalTokens,
      estimatedUsd,
      skipped: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordApiUsage({
      provider: "gemini",
      operation: "gemini_web_grounding",
      modelOrActor: GEMINI_FAST_MODEL,
      status: "ERROR",
      durationMs: Date.now() - startedAt,
      errorMessage: msg,
      searchRunId: params.searchRunId,
    });
    await recordAppLog({
      level: "WARN",
      source: "gemini",
      message: `Gemini web search grounding failed for ${params.companyName}: ${msg}`,
      metadata: { searchRunId: params.searchRunId, model: GEMINI_FAST_MODEL },
    });
    return {
      website: null,
      domain: null,
      companyPhone: null,
      contacts: [],
      skipped: false,
      error: msg,
    };
  }
}

export const geminiWebSearchEnrichment = groundCompanyContactsWithGemini;

/**
 * Generates final personalized 3-sentence B2B outreach pitch using gemini-3.8-flash.
 */
export async function generatePitchWithGemini(params: {
  companyName: string;
  industryDomain: string;
  primaryContactName?: string | null;
  primaryContactDesignation?: string | null;
  rolesSummary: string;
  fallbackPitch: string;
  modelOverride?: string;
}): Promise<{
  pitch: string;
  model: string;
  tokensSent: number;
  tokensReceived: number;
  totalTokens: number;
}> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Use the static outreach template or configure GEMINI_API_KEY."
    );
  }

  const model = params.modelOverride || GEMINI_PITCH_MODEL;
  const recipient = params.primaryContactName
    ? `${params.primaryContactName} (${params.primaryContactDesignation || "HR / Leadership"})`
    : "the hiring team";

  const prompt = `Write a hyper-personalized, 3-sentence B2B outreach message from a specialized recruitment/staffing agency to ${recipient} at "${params.companyName}" (Industry Domain: ${params.industryDomain}).

Open roles observed:
${params.rolesSummary || "- Active hiring"}

Requirements:
- Exactly 3 concise, high-signal sentences suitable for WhatsApp or Email.
- Reference ${params.companyName} and at least one exact open role / urgency signal.
- Zero generic marketing fluff or placeholders like [Your Name]. Return plain text only.`;

  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: { temperature: 0.4 },
  });

  const usage = response.usageMetadata;
  const tokensSent = usage?.promptTokenCount ?? 0;
  const tokensReceived =
    (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
  const totalTokens = usage?.totalTokenCount ?? tokensSent + tokensReceived;

  return {
    pitch: response.text?.trim() || params.fallbackPitch,
    model,
    tokensSent,
    tokensReceived,
    totalTokens,
  };
}
