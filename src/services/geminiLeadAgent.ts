import { GoogleGenAI, ThinkingLevel, Type, type Schema } from "@google/genai";
import { prisma } from "@/lib/prisma";
import {
  calculateLeadScore,
  hasUrgencySignal,
  isLikelyConsultancy,
  normalizeCompanyName,
} from "@/lib/normalize";
import { resolveGeminiModel, type GeminiFlashModelId } from "@/lib/utils";

export type DiscoveryStage =
  | "SEARCHING_PORTALS"
  | "FILTERING_CONSULTANCIES"
  | "ENRICHING_CONTACTS"
  | "SCORING_LEADS"
  | "COMPLETED"
  | "ERROR";

export interface DiscoveryProgressEvent {
  stage: DiscoveryStage;
  message: string;
  detail?: string;
  progressPercent?: number;
  portal?: string;
  portalIndex?: number;
  totalPortals?: number;
  companyName?: string;
  companyIndex?: number;
  totalCompanies?: number;
  refreshInbox?: boolean;
  stats?: {
    jobsFound: number;
    consultanciesFiltered: number;
    blacklistedSkipped: number;
    companiesUpserted: number;
    companiesEnriched: number;
  };
}

export interface DiscoveryInput {
  targetRoles: string[];
  locations: string[];
  portals: string[];
  excludeConsultancies?: boolean;
  model?: string;
  onProgress?: (event: DiscoveryProgressEvent) => void;
}

export interface DiscoveryResult {
  jobsFound: number;
  consultanciesFiltered: number;
  blacklistedSkipped: number;
  companiesUpserted: number;
  companiesEnriched: number;
  leadIds: string[];
  warnings: string[];
}

export class GeminiAgentError extends Error {
  code: "MISSING_API_KEY" | "QUOTA_EXCEEDED" | "API_ERROR";
  statusCode: number;

  constructor(
    code: "MISSING_API_KEY" | "QUOTA_EXCEEDED" | "API_ERROR",
    message: string,
    statusCode = 500
  ) {
    super(message);
    this.name = "GeminiAgentError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

interface GroundingChunkInfo {
  uri: string;
  title: string;
}

interface RawDiscoveredJob {
  companyName: string;
  jobTitle: string;
  location: string;
  portalSource: string;
  jobUrl?: string;
  urgencySignals?: string;
  postedTimeframe?: string;
  isConsultancy?: boolean;
  consultancyReason?: string;
}

interface RawStage1Response {
  jobs?: RawDiscoveredJob[];
}

interface RawDecisionMaker {
  fullName: string;
  designation: string;
  email?: string | null;
  phoneOrWhatsapp?: string | null;
  linkedinProfileUrl?: string | null;
  confidenceNote?: string;
}

interface RawStage2Response {
  website?: string | null;
  industry?: string | null;
  companySize?: string | null;
  decisionMakers?: RawDecisionMaker[];
  outreachPitch?: string;
}

const PORTAL_SITE_MAP: Record<string, string> = {
  LinkedIn: "site:linkedin.com/jobs",
  Naukri: "site:naukri.com",
  Shine: "site:shine.com",
  Indeed: "site:indeed.com",
};

const PORTAL_DOMAIN_HINTS: Record<string, string[]> = {
  LinkedIn: ["linkedin.com"],
  Naukri: ["naukri.com"],
  Shine: ["shine.com"],
  Indeed: ["indeed.com"],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    throw new GeminiAgentError(
      "MISSING_API_KEY",
      "GEMINI_API_KEY is missing or unconfigured. Add a valid Google Gemini API key to your .env file and restart the server.",
      400
    );
  }
  return new GoogleGenAI({ apiKey });
}

function classifyGeminiError(err: unknown): GeminiAgentError {
  if (err instanceof GeminiAgentError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();

  if (
    lower.includes("429") ||
    lower.includes("quota") ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit")
  ) {
    return new GeminiAgentError(
      "QUOTA_EXCEEDED",
      "Gemini API rate limit or quota reached. Please wait a moment and try again or check your Google AI Studio quota.",
      429
    );
  }

  if (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied") ||
    lower.includes("401") ||
    lower.includes("403")
  ) {
    return new GeminiAgentError(
      "MISSING_API_KEY",
      "Gemini API key was rejected by Google AI. Verify GEMINI_API_KEY in your environment.",
      401
    );
  }

  return new GeminiAgentError(
    "API_ERROR",
    `Gemini API request failed: ${msg}`,
    502
  );
}

/**
 * Safely extracts real web URLs from Gemini Grounding Metadata chunks.
 */
function extractGroundingChunks(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  response: any
): GroundingChunkInfo[] {
  const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];

  const results: GroundingChunkInfo[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (typeof uri === "string" && uri.startsWith("http")) {
      results.push({
        uri: uri.trim(),
        title: typeof title === "string" ? title.trim() : "",
      });
    }
  }
  return results;
}

function parseJsonSafely<T>(rawText: string | undefined): T | null {
  if (!rawText) return null;
  let cleaned = rawText.trim();

  // Strip markdown code fences if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Attempt to locate outermost JSON object
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Calls Gemini with Google Search Grounding + Structured Outputs (`responseSchema`),
 * with automatic retry on 429 and fallback to grounded JSON prompt if the model
 * rejects combined controlled generation + search tools.
 */
async function generateGroundedJson<T>(
  ai: GoogleGenAI,
  modelName: GeminiFlashModelId,
  prompt: string,
  responseSchema: Schema,
  onHeartbeat?: (elapsedSeconds: number) => void
): Promise<{ data: T; groundingChunks: GroundingChunkInfo[] }> {
  const maxAttempts = 2;
  const thinkingConfig = modelName.startsWith("gemini-3")
    ? { thinkingLevel: ThinkingLevel.LOW }
    : undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const startedAt = Date.now();
    const timer = onHeartbeat
      ? setInterval(() => {
          onHeartbeat(Math.round((Date.now() - startedAt) / 1000));
        }, 3500)
      : null;

    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          ...(thinkingConfig ? { thinkingConfig } : {}),
          tools: [{ googleSearch: {} }],
          responseMimeType: "application/json",
          responseSchema,
          temperature: 0.2,
        },
      });

      const groundingChunks = extractGroundingChunks(response);
      const parsed = parseJsonSafely<T>(response.text);
      if (parsed) {
        return { data: parsed, groundingChunks };
      }
      throw new Error("Model returned non-JSON output.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const lower = msg.toLowerCase();

      // Fallback if API rejects responseSchema + googleSearch in the same request
      if (
        lower.includes("controlled generation") ||
        lower.includes("responseschema") ||
        lower.includes("responsemimetype") ||
        lower.includes("invalid_argument")
      ) {
        const fallbackPrompt = `${prompt}\n\nCRITICAL OUTPUT FORMAT: Return ONLY a valid JSON object matching the requested structure. Do not include any markdown commentary outside the JSON.`;
        const fallbackResp = await ai.models.generateContent({
          model: modelName,
          contents: fallbackPrompt,
          config: {
            ...(thinkingConfig ? { thinkingConfig } : {}),
            tools: [{ googleSearch: {} }],
            temperature: 0.2,
          },
        });
        const groundingChunks = extractGroundingChunks(fallbackResp);
        const parsed = parseJsonSafely<T>(fallbackResp.text);
        if (parsed) {
          return { data: parsed, groundingChunks };
        }
      }

      const classified = classifyGeminiError(err);
      if (classified.code === "QUOTA_EXCEEDED" && attempt < maxAttempts) {
        await sleep(2500 * attempt);
        continue;
      }
      throw classified;
    } finally {
      if (timer) clearInterval(timer);
    }
  }

  throw new GeminiAgentError("API_ERROR", "Exhausted Gemini retry attempts.", 502);
}

/**
 * Resolves a verifiable job URL using Gemini Grounding Metadata chunks whenever available
 * so links are grounded and never violate DB uniqueness.
 */
function resolveGroundedJobUrl(
  candidateUrl: string | undefined,
  companyName: string,
  jobTitle: string,
  portal: string,
  chunks: GroundingChunkInfo[],
  usedUrls: Set<string>
): string {
  const domainHints = PORTAL_DOMAIN_HINTS[portal] ?? [];
  const companySlug = normalizeCompanyName(companyName).replace(/\s+/g, "-");
  const titleSlug = jobTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

  // 1. Exact match in grounding chunks
  if (candidateUrl) {
    const trimmed = candidateUrl.trim();
    const exactChunk = chunks.find((c) => c.uri === trimmed);
    if (exactChunk && !usedUrls.has(exactChunk.uri)) {
      usedUrls.add(exactChunk.uri);
      return exactChunk.uri;
    }
  }

  // 2. Match a grounding chunk relevant to company / portal that hasn't been used yet
  const companyTokens = normalizeCompanyName(companyName)
    .split(" ")
    .filter((t) => t.length > 2);

  const matchingChunk = chunks.find((chunk) => {
    if (usedUrls.has(chunk.uri)) return false;
    const hay = `${chunk.title} ${chunk.uri}`.toLowerCase();
    const portalMatch =
      domainHints.length === 0 || domainHints.some((d) => hay.includes(d));
    const companyMatch = companyTokens.some((tok) => hay.includes(tok));
    return portalMatch && companyMatch;
  });

  if (matchingChunk) {
    usedUrls.add(matchingChunk.uri);
    return matchingChunk.uri;
  }

  // 3. Valid portal URL returned directly by the grounded model
  if (candidateUrl && /^https?:\/\/.+/i.test(candidateUrl.trim())) {
    const cleanCandidate = candidateUrl.trim();
    const matchesDomain =
      domainHints.length === 0 ||
      domainHints.some((d) => cleanCandidate.toLowerCase().includes(d));
    const looksGeneric = /^https?:\/\/(www\.)?(linkedin\.com\/jobs\/?|naukri\.com\/?|shine\.com\/?|indeed\.com\/?)$/i.test(
      cleanCandidate
    );
    if (matchesDomain && !looksGeneric && !usedUrls.has(cleanCandidate)) {
      usedUrls.add(cleanCandidate);
      return cleanCandidate;
    }
  }

  // 4. Fallback to any unused portal grounding chunk
  const portalChunk = chunks.find((chunk) => {
    if (usedUrls.has(chunk.uri)) return false;
    const hay = `${chunk.title} ${chunk.uri}`.toLowerCase();
    return domainHints.some((d) => hay.includes(d));
  });

  if (portalChunk) {
    usedUrls.add(portalChunk.uri);
    return portalChunk.uri;
  }

  // 5. If grounding chunks exist for this query, attach unique fragment to top grounded URI
  if (chunks.length > 0) {
    const base = chunks[0].uri.split("#")[0];
    const uniqueGrounded = `${base}#${companySlug}-${titleSlug}`;
    usedUrls.add(uniqueGrounded);
    return uniqueGrounded;
  }

  // 6. Last-resort deterministic portal search URL (never a fabricated job ID)
  const searchQuery = encodeURIComponent(`${jobTitle} ${companyName}`);
  const fallbackUrl =
    portal === "LinkedIn"
      ? `https://www.linkedin.com/jobs/search/?keywords=${searchQuery}`
      : portal === "Naukri"
      ? `https://www.naukri.com/${titleSlug}-jobs?k=${searchQuery}`
      : portal === "Shine"
      ? `https://www.shine.com/job-search/${titleSlug}-jobs?q=${searchQuery}`
      : `https://in.indeed.com/jobs?q=${searchQuery}`;

  usedUrls.add(fallbackUrl);
  return fallbackUrl;
}

const STAGE1_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    jobs: {
      type: Type.ARRAY,
      description: "List of active hiring job postings discovered via Google Search.",
      items: {
        type: Type.OBJECT,
        properties: {
          companyName: {
            type: Type.STRING,
            description: "Exact name of the hiring company.",
          },
          jobTitle: {
            type: Type.STRING,
            description: "Exact job title being hired for.",
          },
          location: {
            type: Type.STRING,
            description: "City or remote region for the job.",
          },
          portalSource: {
            type: Type.STRING,
            description: "One of: LinkedIn, Naukri, Shine, Indeed.",
          },
          jobUrl: {
            type: Type.STRING,
            description: "Real URL of the job posting found in search results.",
          },
          urgencySignals: {
            type: Type.STRING,
            description: "Urgency cues like Immediate joiner, Walk-in, Urgent, Multiple openings.",
          },
          postedTimeframe: {
            type: Type.STRING,
            description: "When it was posted, e.g. '2 days ago', 'This week'.",
          },
          isConsultancy: {
            type: Type.BOOLEAN,
            description:
              "True if the poster is a third-party staffing agency, recruitment consultancy, manpower firm, or placement agency rather than a direct employer.",
          },
          consultancyReason: {
            type: Type.STRING,
            description: "Brief explanation if isConsultancy is true.",
          },
        },
        required: ["companyName", "jobTitle", "location", "portalSource", "isConsultancy"],
      },
    },
  },
  required: ["jobs"],
};

const STAGE2_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    website: {
      type: Type.STRING,
      description: "Official company website URL if found.",
      nullable: true,
    },
    industry: {
      type: Type.STRING,
      description: "Company industry sector, e.g. FinTech SaaS, HealthTech, Manufacturing.",
      nullable: true,
    },
    companySize: {
      type: Type.STRING,
      description: "Approximate employee count range, e.g. '50-200 employees'.",
      nullable: true,
    },
    decisionMakers: {
      type: Type.ARRAY,
      description: "HR, Talent Acquisition, Recruiter, or Founder contacts found via search.",
      items: {
        type: Type.OBJECT,
        properties: {
          fullName: { type: Type.STRING },
          designation: { type: Type.STRING },
          email: { type: Type.STRING, nullable: true },
          phoneOrWhatsapp: { type: Type.STRING, nullable: true },
          linkedinProfileUrl: { type: Type.STRING, nullable: true },
          confidenceNote: {
            type: Type.STRING,
            description: "Where this contact/pattern was found (e.g. LinkedIn profile, careers page).",
          },
        },
        required: ["fullName", "designation", "confidenceNote"],
      },
    },
    outreachPitch: {
      type: Type.STRING,
      description:
        "Hyper-personalized 3-sentence B2B recruitment agency outreach message referencing exact open roles and urgency cues.",
    },
  },
  required: ["decisionMakers", "outreachPitch"],
};

/**
 * Stage 1: Grounded Job Discovery & Consultancy Filter.
 */
export async function discoverHiringSignals(input: DiscoveryInput): Promise<{
  touchedLeadIds: string[];
  jobsFound: number;
  consultanciesFiltered: number;
  blacklistedSkipped: number;
  companiesUpserted: number;
  warnings: string[];
}> {
  const ai = getGeminiClient();
  const modelName = resolveGeminiModel(input.model);
  const excludeConsultancies = input.excludeConsultancies ?? true;
  const portals = input.portals.length > 0 ? input.portals : ["LinkedIn", "Naukri"];
  const rolesText = input.targetRoles.join(", ");
  const locationsText = input.locations.join(", ");

  const touchedLeadIds = new Set<string>();
  const usedUrls = new Set<string>();
  const warnings: string[] = [];

  let jobsFound = 0;
  let consultanciesFiltered = 0;
  let blacklistedSkipped = 0;
  let companiesUpserted = 0;

  for (let i = 0; i < portals.length; i++) {
    const portal = portals[i];
    const siteOperator = PORTAL_SITE_MAP[portal] ?? portal;
    const stage1StartPct = Math.round(5 + (i / portals.length) * 38);
    const stage1MidPct = Math.round(5 + ((i + 0.65) / portals.length) * 38);
    const stage1EndPct = Math.round(5 + ((i + 1) / portals.length) * 38);

    input.onProgress?.({
      stage: "SEARCHING_PORTALS",
      portal,
      portalIndex: i + 1,
      totalPortals: portals.length,
      progressPercent: stage1StartPct,
      message: `Searching ${portal} (${i + 1}/${portals.length}) via ${modelName} + Google Search...`,
      detail: `Querying ${siteOperator} for ${rolesText} in ${locationsText}`,
      stats: {
        jobsFound,
        consultanciesFiltered,
        blacklistedSkipped,
        companiesUpserted,
        companiesEnriched: 0,
      },
    });

    const prompt = `Use Google Search to find up to 6 recent, active job postings on ${portal} (${siteOperator}) for these target roles: ${rolesText}, in these locations: ${locationsText}.

Search instructions:
- Query pattern: ${siteOperator} (${input.targetRoles.map((r) => `"${r}"`).join(" OR ")}) (${input.locations.map((l) => `"${l}"`).join(" OR ")})
- Focus on recently posted openings (last 14 days).
- Identify the exact hiring company name for each job.
- Classify isConsultancy=true for ANY third-party staffing agency, placement consultancy, recruitment firm, manpower agency, or HR outsourcing vendor hiring on behalf of unnamed clients.
- Set isConsultancy=false ONLY for direct product, SaaS, IT services, manufacturing, or SME employers hiring for their own teams.
- Extract urgency signals (e.g., "Immediate joiner", "Walk-in", "Urgent", "Multiple openings") and exact job URLs from the search results.
- Never invent companies or URLs; only return real jobs observed in Google Search results.`;

    try {
      const { data, groundingChunks } = await generateGroundedJson<RawStage1Response>(
        ai,
        modelName,
        prompt,
        STAGE1_RESPONSE_SCHEMA,
        (elapsedSec) => {
          input.onProgress?.({
            stage: "SEARCHING_PORTALS",
            portal,
            portalIndex: i + 1,
            totalPortals: portals.length,
            progressPercent: stage1StartPct,
            message: `Searching ${portal} (${i + 1}/${portals.length}) via ${modelName}... (${elapsedSec}s)`,
            detail: `Still scanning Google Search results for ${portal} (${elapsedSec}s elapsed)`,
            stats: {
              jobsFound,
              consultanciesFiltered,
              blacklistedSkipped,
              companiesUpserted,
              companiesEnriched: 0,
            },
          });
        }
      );

      const rawJobs = Array.isArray(data.jobs) ? data.jobs : [];
      jobsFound += rawJobs.length;

      input.onProgress?.({
        stage: "FILTERING_CONSULTANCIES",
        portal,
        portalIndex: i + 1,
        totalPortals: portals.length,
        progressPercent: stage1MidPct,
        message: `Filtering consultancies & deduplicating ${rawJobs.length} signals from ${portal}...`,
        detail: `${portal} returned ${rawJobs.length} job posting(s); checking agency filter & blacklist`,
        stats: {
          jobsFound,
          consultanciesFiltered,
          blacklistedSkipped,
          companiesUpserted,
          companiesEnriched: 0,
        },
      });

      let portalConsultancies = 0;
      let portalSaved = 0;

      for (const job of rawJobs) {
        if (!job.companyName?.trim() || !job.jobTitle?.trim()) continue;

        const cleanCompanyName = job.companyName.trim();
        const detectedConsultancy =
          Boolean(job.isConsultancy) || isLikelyConsultancy(cleanCompanyName);

        if (detectedConsultancy && excludeConsultancies) {
          consultanciesFiltered += 1;
          portalConsultancies += 1;
          continue;
        }

        const normalizedName = normalizeCompanyName(cleanCompanyName);
        if (!normalizedName) continue;

        const existingLead = await prisma.companyLead.findUnique({
          where: { normalizedName },
        });

        if (existingLead?.isBlacklisted) {
          blacklistedSkipped += 1;
          continue;
        }

        const resolvedUrl = resolveGroundedJobUrl(
          job.jobUrl,
          cleanCompanyName,
          job.jobTitle,
          portal,
          groundingChunks,
          usedUrls
        );

        let companyLeadId: string;

        if (!existingLead) {
          const created = await prisma.companyLead.create({
            data: {
              companyName: cleanCompanyName,
              normalizedName,
              isConsultancy: detectedConsultancy,
              leadScore: 30,
            },
          });
          companyLeadId = created.id;
          companiesUpserted += 1;
        } else {
          companyLeadId = existingLead.id;
        }

        // Upsert job signal safely on unique jobUrl
        await prisma.jobSignal.upsert({
          where: { jobUrl: resolvedUrl },
          update: {
            urgencySignals: job.urgencySignals?.trim() || "",
            postedTimeframe: job.postedTimeframe?.trim() || null,
          },
          create: {
            companyLeadId,
            jobTitle: job.jobTitle.trim(),
            location: job.location?.trim() || locationsText,
            portalSource: portal,
            jobUrl: resolvedUrl,
            urgencySignals: job.urgencySignals?.trim() || "",
            postedTimeframe: job.postedTimeframe?.trim() || null,
          },
        });

        touchedLeadIds.add(companyLeadId);
        portalSaved += 1;
      }

      input.onProgress?.({
        stage: "FILTERING_CONSULTANCIES",
        portal,
        portalIndex: i + 1,
        totalPortals: portals.length,
        progressPercent: stage1EndPct,
        refreshInbox: portalSaved > 0,
        message: `${portal} complete: ${portalSaved} direct job signal(s) saved (${portalConsultancies} consultancies excluded).`,
        detail: `${portal} finished (${i + 1}/${portals.length} portals done)`,
        stats: {
          jobsFound,
          consultanciesFiltered,
          blacklistedSkipped,
          companiesUpserted,
          companiesEnriched: 0,
        },
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      if (classified.code === "MISSING_API_KEY") {
        throw classified;
      }
      if (classified.code === "QUOTA_EXCEEDED") {
        warnings.push(`${portal}: ${classified.message}`);
        if (touchedLeadIds.size === 0 && i === portals.length - 1) {
          throw classified;
        }
        break;
      }
      warnings.push(`${portal} scan warning: ${classified.message}`);
    }

    if (i < portals.length - 1) {
      await sleep(700);
    }
  }

  return {
    touchedLeadIds: Array.from(touchedLeadIds),
    jobsFound,
    consultanciesFiltered,
    blacklistedSkipped,
    companiesUpserted,
    warnings,
  };
}

/**
 * Stage 2: Decision-Maker & Contact Waterfall Enrichment + Personalized Pitch + Lead Score.
 */
export async function enrichCompanyLead(
  companyLeadId: string,
  options?: { model?: string; onHeartbeat?: (elapsedSeconds: number) => void }
): Promise<{
  companyName: string;
  leadScore: number;
  decisionMakersAdded: number;
}> {
  const ai = getGeminiClient();
  const modelName = resolveGeminiModel(options?.model);

  const lead = await prisma.companyLead.findUnique({
    where: { id: companyLeadId },
    include: {
      jobSignals: true,
      decisionMakers: true,
    },
  });

  if (!lead) {
    throw new Error(`CompanyLead not found: ${companyLeadId}`);
  }

  const rolesList = lead.jobSignals
    .map(
      (j) =>
        `- ${j.jobTitle} (${j.location}, via ${j.portalSource}${
          j.urgencySignals ? `, urgency: ${j.urgencySignals}` : ""
        })`
    )
    .join("\n");

  const prompt = `You are a B2B recruitment intelligence researcher. Use Google Search to enrich the hiring company "${lead.companyName}" and find HR / Talent Acquisition / Founder decision-makers.

Active open roles detected for "${lead.companyName}":
${rolesList || "- General technical & business hiring"}

Execute targeted searches for:
1. Official company website (/contact, /about, /careers), industry sector, and approximate company size.
2. Publicly indexed LinkedIn profiles: site:linkedin.com/in/ "${lead.companyName}" ("HR" OR "Talent Acquisition" OR "Recruiter" OR "Founder")
3. Public business directories, company contact pages, or press releases for official phone numbers, WhatsApp business numbers, and corporate email addresses or verified domain email formats.

Also write a hyper-personalized, 3-sentence B2B outreach message from a specialized recruitment agency offering pre-vetted candidates. It MUST explicitly reference "${lead.companyName}" and their exact open role titles / urgency signals above, with zero generic marketing fluff.

Strict factual grounding rule: Only include emails, phone numbers, and LinkedIn profile URLs actually observed in Google Search results. If an email or phone number is not publicly found, return null for that field and explain what was found in confidenceNote.`;

  const { data, groundingChunks } = await generateGroundedJson<RawStage2Response>(
    ai,
    modelName,
    prompt,
    STAGE2_RESPONSE_SCHEMA,
    options?.onHeartbeat
  );

  const topGroundingNote =
    groundingChunks.length > 0
      ? `Verified sources: ${groundingChunks
          .slice(0, 2)
          .map((c) => c.title || c.uri)
          .join(", ")}`
      : "";

  const existingNames = new Set(
    lead.decisionMakers.map((dm) => dm.fullName.toLowerCase().trim())
  );

  let decisionMakersAdded = 0;
  const incomingDms = Array.isArray(data.decisionMakers) ? data.decisionMakers : [];

  for (const dm of incomingDms) {
    if (!dm.fullName?.trim() || !dm.designation?.trim()) continue;
    const key = dm.fullName.toLowerCase().trim();
    if (existingNames.has(key)) continue;

    // Validate LinkedIn URL if present
    const cleanLinkedin =
      dm.linkedinProfileUrl && dm.linkedinProfileUrl.includes("linkedin.com")
        ? dm.linkedinProfileUrl.trim()
        : null;

    // Grounded chunk match for confidence note
    const matchingChunk = groundingChunks.find((c) =>
      c.title.toLowerCase().includes(dm.fullName.toLowerCase().split(" ")[0] ?? "")
    );
    const noteParts = [
      dm.confidenceNote?.trim(),
      matchingChunk ? `Grounded source: ${matchingChunk.uri}` : topGroundingNote,
    ].filter(Boolean);

    await prisma.decisionMaker.create({
      data: {
        companyLeadId: lead.id,
        fullName: dm.fullName.trim(),
        designation: dm.designation.trim(),
        email: dm.email?.trim() || null,
        phoneOrWhatsapp: dm.phoneOrWhatsapp?.trim() || null,
        linkedinProfileUrl: cleanLinkedin,
        confidenceNote: noteParts.join(" | "),
      },
    });
    existingNames.add(key);
    decisionMakersAdded += 1;
  }

  // Re-fetch decision makers + job signals to calculate accurate score
  const refreshed = await prisma.companyLead.findUniqueOrThrow({
    where: { id: lead.id },
    include: {
      jobSignals: true,
      decisionMakers: true,
    },
  });

  const hasUrgency = hasUrgencySignal(
    refreshed.jobSignals.map((j) => `${j.urgencySignals} ${j.jobTitle}`)
  );
  const hasDirectContact = refreshed.decisionMakers.some(
    (dm) => Boolean(dm.email?.trim()) || Boolean(dm.phoneOrWhatsapp?.trim())
  );

  const leadScore = calculateLeadScore({
    openRoleCount: refreshed.jobSignals.length,
    hasUrgency,
    hasDirectContact,
  });

  const websiteClean =
    data.website && /^https?:\/\//i.test(data.website.trim())
      ? data.website.trim()
      : lead.website;

  await prisma.companyLead.update({
    where: { id: lead.id },
    data: {
      website: websiteClean,
      industry: data.industry?.trim() || lead.industry,
      companySize: data.companySize?.trim() || lead.companySize,
      outreachPitch: data.outreachPitch?.trim() || lead.outreachPitch,
      leadScore,
    },
  });

  return {
    companyName: lead.companyName,
    leadScore,
    decisionMakersAdded,
  };
}

/**
 * Full 2-Stage Pipeline: Discovers jobs, filters consultancies, enriches contacts sequentially
 * with rate-limit delays, and scores leads.
 */
export async function runDiscoveryAndEnrichmentPipeline(
  input: DiscoveryInput
): Promise<DiscoveryResult> {
  const stage1 = await discoverHiringSignals(input);

  // Also include any unenriched non-blacklisted leads from touched set
  const leadsToEnrich = await prisma.companyLead.findMany({
    where: {
      id: { in: stage1.touchedLeadIds },
      isBlacklisted: false,
    },
    include: {
      decisionMakers: true,
      jobSignals: true,
    },
  });

  let companiesEnriched = 0;
  const warnings = [...stage1.warnings];

  for (let i = 0; i < leadsToEnrich.length; i++) {
    const lead = leadsToEnrich[i];
    const needsEnrichment =
      lead.decisionMakers.length === 0 || !lead.outreachPitch?.trim();
    const enrichStartPct = Math.round(
      45 + (i / Math.max(1, leadsToEnrich.length)) * 50
    );
    const enrichEndPct = Math.round(
      45 + ((i + 1) / Math.max(1, leadsToEnrich.length)) * 50
    );

    if (needsEnrichment) {
      input.onProgress?.({
        stage: "ENRICHING_CONTACTS",
        companyName: lead.companyName,
        companyIndex: i + 1,
        totalCompanies: leadsToEnrich.length,
        progressPercent: enrichStartPct,
        message: `Enriching HR contacts & outreach pitch for ${lead.companyName} (${i + 1}/${leadsToEnrich.length})...`,
        detail: `Searching website, LinkedIn HR profiles & corporate contacts for ${lead.companyName}`,
        stats: {
          jobsFound: stage1.jobsFound,
          consultanciesFiltered: stage1.consultanciesFiltered,
          blacklistedSkipped: stage1.blacklistedSkipped,
          companiesUpserted: stage1.companiesUpserted,
          companiesEnriched,
        },
      });

      try {
        const enriched = await enrichCompanyLead(lead.id, {
          model: input.model,
          onHeartbeat: (elapsedSec) => {
            input.onProgress?.({
              stage: "ENRICHING_CONTACTS",
              companyName: lead.companyName,
              companyIndex: i + 1,
              totalCompanies: leadsToEnrich.length,
              progressPercent: enrichStartPct,
              message: `Enriching ${lead.companyName} (${i + 1}/${leadsToEnrich.length})... (${elapsedSec}s)`,
              detail: `Searching LinkedIn & company directory for ${lead.companyName} (${elapsedSec}s elapsed)`,
              stats: {
                jobsFound: stage1.jobsFound,
                consultanciesFiltered: stage1.consultanciesFiltered,
                blacklistedSkipped: stage1.blacklistedSkipped,
                companiesUpserted: stage1.companiesUpserted,
                companiesEnriched,
              },
            });
          },
        });
        companiesEnriched += 1;
        input.onProgress?.({
          stage: "ENRICHING_CONTACTS",
          companyName: lead.companyName,
          companyIndex: i + 1,
          totalCompanies: leadsToEnrich.length,
          progressPercent: enrichEndPct,
          refreshInbox: true,
          message: `Enriched ${lead.companyName}: +${enriched.decisionMakersAdded} contact(s), Score ${enriched.leadScore}/100`,
          detail: `Saved HR dossier & personalized 3-sentence outreach pitch for ${lead.companyName}`,
          stats: {
            jobsFound: stage1.jobsFound,
            consultanciesFiltered: stage1.consultanciesFiltered,
            blacklistedSkipped: stage1.blacklistedSkipped,
            companiesUpserted: stage1.companiesUpserted,
            companiesEnriched,
          },
        });
      } catch (err) {
        const classified = classifyGeminiError(err);
        warnings.push(`Enrichment failed for ${lead.companyName}: ${classified.message}`);
        if (classified.code === "QUOTA_EXCEEDED") {
          break;
        }
      }

      if (i < leadsToEnrich.length - 1) {
        await sleep(800);
      }
    } else {
      // Recalculate score in case new job signals were attached
      const hasUrgency = hasUrgencySignal(
        lead.jobSignals.map((j) => `${j.urgencySignals} ${j.jobTitle}`)
      );
      const hasDirectContact = lead.decisionMakers.some(
        (dm) => Boolean(dm.email?.trim()) || Boolean(dm.phoneOrWhatsapp?.trim())
      );
      const updatedScore = calculateLeadScore({
        openRoleCount: lead.jobSignals.length,
        hasUrgency,
        hasDirectContact,
      });
      await prisma.companyLead.update({
        where: { id: lead.id },
        data: { leadScore: updatedScore },
      });
    }
  }

  input.onProgress?.({
    stage: "SCORING_LEADS",
    progressPercent: 98,
    message: `Scored ${leadsToEnrich.length} hiring companies and updated Lead Inbox.`,
    detail: `Calculated urgency & contact availability scores across ${leadsToEnrich.length} company lead(s)`,
    stats: {
      jobsFound: stage1.jobsFound,
      consultanciesFiltered: stage1.consultanciesFiltered,
      blacklistedSkipped: stage1.blacklistedSkipped,
      companiesUpserted: stage1.companiesUpserted,
      companiesEnriched,
    },
  });

  input.onProgress?.({
    stage: "COMPLETED",
    progressPercent: 100,
    refreshInbox: true,
    message: `Discovery complete: ${stage1.companiesUpserted} new companies, ${companiesEnriched} enriched, ${stage1.consultanciesFiltered} consultancies filtered.`,
    detail: `Finished scanning ${input.portals.length} portal(s)`,
    stats: {
      jobsFound: stage1.jobsFound,
      consultanciesFiltered: stage1.consultanciesFiltered,
      blacklistedSkipped: stage1.blacklistedSkipped,
      companiesUpserted: stage1.companiesUpserted,
      companiesEnriched,
    },
  });

  return {
    jobsFound: stage1.jobsFound,
    consultanciesFiltered: stage1.consultanciesFiltered,
    blacklistedSkipped: stage1.blacklistedSkipped,
    companiesUpserted: stage1.companiesUpserted,
    companiesEnriched,
    leadIds: stage1.touchedLeadIds,
    warnings,
  };
}
