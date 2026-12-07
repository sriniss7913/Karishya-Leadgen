import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { prisma } from "@/lib/prisma";
import {
  calculateLeadScore,
  hasUrgencySignal,
  isLikelyConsultancy,
  normalizeCompanyName,
} from "@/lib/normalize";
import { getConfiguredGeminiModel } from "@/lib/settings";
import { resolveGeminiModel } from "@/lib/utils";
import { recordApiUsage, recordAppLog } from "@/lib/telemetry";
import type { ApifyJobItem } from "@/services/apifyService";

export interface QualifiedCompanyBatchResult {
  touchedLeadIds: string[];
  consultanciesFiltered: number;
  blacklistedSkipped: number;
  companiesUpserted: number;
  warnings: string[];
}

interface RawCompanyQualification {
  normalizedName: string;
  isConsultancy: boolean;
  consultancyReason?: string;
  industry?: string | null;
  companySize?: string | null;
  website?: string | null;
  domain?: string | null;
  urgencySummary?: string;
  outreachPitch: string;
}

interface RawGeminiQualificationResponse {
  companies?: RawCompanyQualification[];
}

const QUALIFICATION_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    companies: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          normalizedName: { type: Type.STRING },
          isConsultancy: {
            type: Type.BOOLEAN,
            description:
              "True if third-party recruitment agency, placement consultancy, staffing vendor, or blind hiring ad.",
          },
          consultancyReason: { type: Type.STRING },
          industry: { type: Type.STRING, nullable: true },
          companySize: { type: Type.STRING, nullable: true },
          website: { type: Type.STRING, nullable: true },
          domain: { type: Type.STRING, nullable: true },
          urgencySummary: { type: Type.STRING },
          outreachPitch: {
            type: Type.STRING,
            description:
              "Hyper-personalized 3-sentence B2B recruitment agency pitch referencing exact open roles and urgency cues.",
          },
        },
        required: ["normalizedName", "isConsultancy", "outreachPitch"],
      },
    },
  },
  required: ["companies"],
};

function extractDomainFromUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.startsWith("http") ? url : `https://${url}`);
    return parsed.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return null;
  }
}

function buildFallbackPitch(companyName: string, jobTitles: string[], urgency: string): string {
  const rolesStr = jobTitles.slice(0, 2).join(" and ");
  const urgencyClause = urgency ? ` (${urgency})` : "";
  return `Hi Team, noticed ${companyName} is actively hiring for ${rolesStr}${urgencyClause}. Our specialized recruitment desk maintains a pre-vetted bench of domain-ready candidates available for quick interviews. Would you be open to a brief 10-minute call this week to see if we can accelerate closing these positions?`;
}

/**
 * Qualifies Apify-extracted jobs using Gemini 2.5 Flash (no googleSearch tool):
 * filters out rival consultancies, deduplicates companies, scores urgency,
 * and writes personalized outreach pitches + JobSignals to PostgreSQL.
 */
export async function qualifyAndPersistJobs(params: {
  jobs: ApifyJobItem[];
  excludeConsultancies: boolean;
  model?: string;
  searchRunId?: string;
}): Promise<QualifiedCompanyBatchResult> {
  const warnings: string[] = [];
  if (params.jobs.length === 0) {
    return {
      touchedLeadIds: [],
      consultanciesFiltered: 0,
      blacklistedSkipped: 0,
      companiesUpserted: 0,
      warnings,
    };
  }

  // Group jobs by normalizedName first
  const grouped = new Map<
    string,
    {
      displayCompanyName: string;
      jobs: ApifyJobItem[];
      website: string | null;
      linkedinUrl: string | null;
    }
  >();

  for (const job of params.jobs) {
    const norm = normalizeCompanyName(job.companyName);
    if (!norm) continue;

    const entry = grouped.get(norm);
    if (!entry) {
      grouped.set(norm, {
        displayCompanyName: job.companyName.trim(),
        jobs: [job],
        website: job.companyWebsite ?? null,
        linkedinUrl: job.companyLinkedinUrl ?? null,
      });
    } else {
      entry.jobs.push(job);
      if (!entry.website && job.companyWebsite) entry.website = job.companyWebsite;
      if (!entry.linkedinUrl && job.companyLinkedinUrl) {
        entry.linkedinUrl = job.companyLinkedinUrl;
      }
    }
  }

  // Filter out already-blacklisted companies up front
  const existingLeads = await prisma.companyLead.findMany({
    where: {
      normalizedName: { in: Array.from(grouped.keys()) },
    },
    include: {
      decisionMakers: true,
      jobSignals: true,
    },
  });

  const existingByNorm = new Map(existingLeads.map((l) => [l.normalizedName, l]));
  let blacklistedSkipped = 0;

  for (const norm of Array.from(grouped.keys())) {
    if (existingByNorm.get(norm)?.isBlacklisted) {
      grouped.delete(norm);
      blacklistedSkipped += 1;
    }
  }

  if (grouped.size === 0) {
    return {
      touchedLeadIds: [],
      consultanciesFiltered: 0,
      blacklistedSkipped,
      companiesUpserted: 0,
      warnings,
    };
  }

  // Qualify via Gemini 2.5 Flash in structured JSON mode (graceful fallback if key missing)
  const aiQualifications = new Map<string, RawCompanyQualification>();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const activeModel = params.model
    ? resolveGeminiModel(params.model)
    : await getConfiguredGeminiModel();

  if (apiKey && apiKey !== "your-gemini-api-key-here") {
    try {
      const ai = new GoogleGenAI({ apiKey });
      const entries = Array.from(grouped.entries());
      const chunkSize = 15;

      for (let i = 0; i < entries.length; i += chunkSize) {
        const batch = entries.slice(i, i + chunkSize);
        const summaryPayload = batch.map(([norm, val]) => ({
          normalizedName: norm,
          companyName: val.displayCompanyName,
          website: val.website,
          openRoles: val.jobs.map((j) => ({
            title: j.jobTitle,
            location: j.location,
            portal: j.portalSource,
            urgency: j.urgencySignals,
            snippet: j.descriptionSnippet?.slice(0, 220),
          })),
        }));

        const prompt = `You are a B2B recruitment intelligence classifier. Analyze these hiring companies extracted from job portals.

For each company:
1. Determine isConsultancy=true if it is a third-party staffing agency, placement consultancy, recruitment firm, manpower agency, or blind hiring ad hiring on behalf of external clients. Set isConsultancy=false ONLY for direct employers hiring for their own teams.
2. Infer industry, approximate companySize, official website, and clean domain (e.g. "acme.io") if obvious from company name/website.
3. Write a hyper-personalized 3-sentence B2B recruitment agency outreachPitch referencing the exact open role titles and urgency cues, with zero generic fluff.

Companies JSON:
${JSON.stringify(summaryPayload, null, 2)}`;

        const startedAt = Date.now();
        try {
          const response = await ai.models.generateContent({
            model: activeModel,
            contents: prompt,
            config: {
              responseMimeType: "application/json",
              responseSchema: QUALIFICATION_SCHEMA,
              temperature: 0.2,
            },
          });

          const usage = response.usageMetadata;
          const tokensSent = usage?.promptTokenCount ?? 0;
          const tokensReceived =
            (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
          const totalTokens = usage?.totalTokenCount ?? tokensSent + tokensReceived;

          await recordApiUsage({
            provider: "gemini",
            operation: "generateContent",
            modelOrActor: activeModel,
            status: "SUCCESS",
            tokensSent,
            tokensReceived,
            totalTokens,
            unitsCount: batch.length,
            durationMs: Date.now() - startedAt,
            searchRunId: params.searchRunId,
          });

          const parsed = JSON.parse(
            response.text || "{}"
          ) as RawGeminiQualificationResponse;
          for (const item of parsed.companies ?? []) {
            if (item.normalizedName) {
              aiQualifications.set(item.normalizedName, item);
            }
          }
        } catch (batchErr) {
          const msg =
            batchErr instanceof Error ? batchErr.message : String(batchErr);
          await recordApiUsage({
            provider: "gemini",
            operation: "generateContent",
            modelOrActor: activeModel,
            status: "ERROR",
            unitsCount: batch.length,
            durationMs: Date.now() - startedAt,
            errorMessage: msg,
            searchRunId: params.searchRunId,
          });
          throw batchErr;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Gemini qualification fallback used: ${msg}`);
      await recordAppLog({
        level: "ERROR",
        source: "gemini",
        message: `Gemini qualification error (${activeModel}): ${msg}`,
        metadata: { searchRunId: params.searchRunId, model: activeModel },
      });
    }
  } else {
    warnings.push(
      "GEMINI_API_KEY is not configured; using deterministic consultancy filtering and pitch templates."
    );
  }

  let consultanciesFiltered = 0;
  let companiesUpserted = 0;
  const touchedLeadIds: string[] = [];

  for (const [norm, group] of grouped.entries()) {
    const aiInfo = aiQualifications.get(norm);
    const detectedConsultancy =
      Boolean(aiInfo?.isConsultancy) ||
      isLikelyConsultancy(group.displayCompanyName, aiInfo?.industry);

    if (detectedConsultancy && params.excludeConsultancies) {
      consultanciesFiltered += 1;
      continue;
    }

    const existing = existingByNorm.get(norm);
    const website = aiInfo?.website || group.website || existing?.website || null;
    const domain =
      aiInfo?.domain?.toLowerCase().trim() ||
      extractDomainFromUrl(website) ||
      existing?.domain ||
      null;

    const urgencySignalsList = group.jobs.map(
      (j) => `${j.urgencySignals} ${j.jobTitle}`
    );
    const hasUrgency =
      hasUrgencySignal(urgencySignalsList) ||
      Boolean(
        aiInfo?.urgencySummary &&
          /urgent|immediate|multiple/i.test(aiInfo.urgencySummary)
      );

    const existingHasContact =
      existing?.decisionMakers.some(
        (dm) => Boolean(dm.email?.trim()) || Boolean(dm.phoneOrWhatsapp?.trim())
      ) ?? false;

    const combinedRoleCount = new Set([
      ...(existing?.jobSignals.map((j) => j.jobUrl) ?? []),
      ...group.jobs.map((j) => j.jobUrl),
    ]).size;

    const leadScore = calculateLeadScore({
      openRoleCount: combinedRoleCount,
      hasUrgency,
      hasDirectContact: existingHasContact,
    });

    const outreachPitch =
      aiInfo?.outreachPitch?.trim() ||
      existing?.outreachPitch ||
      buildFallbackPitch(
        group.displayCompanyName,
        group.jobs.map((j) => j.jobTitle),
        group.jobs.find((j) => j.urgencySignals)?.urgencySignals || ""
      );

    let companyLeadId: string;

    if (!existing) {
      const created = await prisma.companyLead.create({
        data: {
          companyName: group.displayCompanyName,
          normalizedName: norm,
          website,
          domain,
          linkedinUrl: group.linkedinUrl,
          industry: aiInfo?.industry ?? null,
          companySize: aiInfo?.companySize ?? null,
          isConsultancy: detectedConsultancy,
          leadScore,
          outreachPitch,
        },
      });
      companyLeadId = created.id;
      companiesUpserted += 1;
    } else {
      await prisma.companyLead.update({
        where: { id: existing.id },
        data: {
          website: website ?? existing.website,
          domain: domain ?? existing.domain,
          linkedinUrl: group.linkedinUrl ?? existing.linkedinUrl,
          industry: aiInfo?.industry ?? existing.industry,
          companySize: aiInfo?.companySize ?? existing.companySize,
          outreachPitch: existing.outreachPitch || outreachPitch,
          leadScore,
        },
      });
      companyLeadId = existing.id;
    }

    for (const job of group.jobs) {
      await prisma.jobSignal.upsert({
        where: { jobUrl: job.jobUrl },
        update: {
          urgencySignals: job.urgencySignals,
          postedTimeframe: job.postedTimeframe,
          postedAt: job.postedAt,
          salaryText: job.salaryText,
          jobPosterName: job.jobPosterName,
          jobPosterProfileUrl: job.jobPosterProfileUrl,
        },
        create: {
          companyLeadId,
          jobTitle: job.jobTitle,
          location: job.location,
          portalSource: job.portalSource,
          jobUrl: job.jobUrl,
          urgencySignals: job.urgencySignals,
          postedTimeframe: job.postedTimeframe,
          postedAt: job.postedAt,
          salaryText: job.salaryText,
          jobPosterName: job.jobPosterName,
          jobPosterProfileUrl: job.jobPosterProfileUrl,
        },
      });
    }

    touchedLeadIds.push(companyLeadId);
  }

  return {
    touchedLeadIds,
    consultanciesFiltered,
    blacklistedSkipped,
    companiesUpserted,
    warnings,
  };
}
