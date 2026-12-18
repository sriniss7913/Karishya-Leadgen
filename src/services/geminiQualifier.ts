import { GoogleGenAI, Type, type Schema } from "@google/genai";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  calculateLeadScore,
  hasUrgencySignal,
  isLikelyConsultancy,
  isValidDirectLinkedInProfileUrl,
  normalizeCompanyName,
} from "@/lib/normalize";
import { isCompanyAllowedBySizeTiers } from "@/lib/companySizeTiers";
import {
  CANONICAL_INDUSTRY_DOMAINS,
  resolveCanonicalDomain,
} from "@/lib/industryDomains";
import { GEMINI_FAST_MODEL } from "@/services/geminiService";
import { resolveGeminiModel, formatInrFromUsd } from "@/lib/utils";
import { recordActivityLog, recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { appendRunLog } from "@/services/runLogger";
import type { ApifyJobItem } from "@/services/apifyService";

export interface QualifiedCompanyBatchResult {
  touchedLeadIds: string[];
  consultanciesFiltered: number;
  blacklistedSkipped: number;
  directCompaniesCount: number;
  companiesUpserted: number;
  duplicatesSkipped: number;
  warnings: string[];
}

interface RawCompanyQualification {
  normalizedName: string;
  isConsultancy: boolean;
  consultancyReason?: string;
  industryDomain: string;
  industry?: string | null;
  companySize?: string | null;
  employeeCount?: number | null;
  website?: string | null;
  domain?: string | null;
  urgencySummary?: string;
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
          industryDomain: {
            type: Type.STRING,
            description: `Must be exact match from: ${CANONICAL_INDUSTRY_DOMAINS.join(", ")}`,
          },
          industry: { type: Type.STRING, nullable: true },
          companySize: {
            type: Type.STRING,
            nullable: true,
            description:
              'Employee headcount range: "1-50", "51-200", "201-500", "501-1000", "1001-3000", or "3000+" if large enterprise/MNC.',
          },
          employeeCount: {
            type: Type.INTEGER,
            nullable: true,
            description: "Estimated total employee headcount as an integer if known.",
          },
          website: { type: Type.STRING, nullable: true },
          domain: { type: Type.STRING, nullable: true },
          urgencySummary: { type: Type.STRING },
        },
        required: ["normalizedName", "isConsultancy", "industryDomain"],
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

/**
 * Globally deduplicates incoming Apify jobs by job_url and (normalizedName, location)
 * in PostgreSQL BEFORE running AI classification so duplicate companies are never billed twice.
 * Runs one lightweight Gemini call ONLY on newly discovered companies to classify
 * isConsultancy + canonical industryDomain (does NOT generate AI pitches on ingestion).
 */
export async function qualifyAndPersistJobs(params: {
  jobs: ApifyJobItem[];
  excludeConsultancies: boolean;
  industryDomain?: string;
  companySizeTiers?: string[];
  model?: string;
  searchRunId?: string;
  triggeredByUserId?: string | null;
  maxNetNewCompanies?: number;
}): Promise<QualifiedCompanyBatchResult> {
  const warnings: string[] = [];
  if (params.jobs.length === 0) {
    await appendRunLog(params.searchRunId, {
      level: "WARN",
      source: "FILTER",
      message: "No jobs passed date/role normalization — skipping AI qualification & DB save.",
    });
    return {
      touchedLeadIds: [],
      consultanciesFiltered: 0,
      blacklistedSkipped: 0,
      companiesUpserted: 0,
      directCompaniesCount: 0,
      duplicatesSkipped: 0,
      warnings,
    };
  }

  // 1. Deduplicate incoming job_urls globally against PostgreSQL BEFORE AI
  const incomingUrls = Array.from(
    new Set(params.jobs.map((j) => j.jobUrl.trim()).filter(Boolean))
  );
  const existingSignalsByUrl = await prisma.jobSignal.findMany({
    where: { jobUrl: { in: incomingUrls } },
    select: { jobUrl: true },
  });
  const knownUrls = new Set(existingSignalsByUrl.map((s) => s.jobUrl));

  let duplicatesSkipped = 0;
  const freshJobs: ApifyJobItem[] = [];
  const seenInBatchUrls = new Set<string>();

  for (const job of params.jobs) {
    const cleanUrl = job.jobUrl.trim();
    if (knownUrls.has(cleanUrl) || seenInBatchUrls.has(cleanUrl)) {
      duplicatesSkipped += 1;
      continue;
    }
    seenInBatchUrls.add(cleanUrl);
    freshJobs.push(job);
  }

  if (freshJobs.length === 0) {
    await appendRunLog(params.searchRunId, {
      level: "INFO",
      source: "FILTER",
      message: `Dropped ${duplicatesSkipped} duplicate job URL(s) already in DB; 0 fresh postings left to process.`,
      meta: { duplicatesSkipped },
    });
    return {
      touchedLeadIds: [],
      consultanciesFiltered: 0,
      blacklistedSkipped: 0,
      companiesUpserted: 0,
      directCompaniesCount: 0,
      duplicatesSkipped,
      warnings,
    };
  }

  // 2. Group fresh jobs by normalizedName
  const grouped = new Map<
    string,
    {
      displayCompanyName: string;
      jobs: ApifyJobItem[];
      website: string | null;
      linkedinUrl: string | null;
      rawCompanySize: string | null;
      rawEmployeeCount: number | null;
    }
  >();

  for (const job of freshJobs) {
    const norm = normalizeCompanyName(job.companyName);
    if (!norm) continue;

    const entry = grouped.get(norm);
    if (!entry) {
      grouped.set(norm, {
        displayCompanyName: job.companyName.trim(),
        jobs: [job],
        website: job.companyWebsite ?? null,
        linkedinUrl: job.companyLinkedinUrl ?? null,
        rawCompanySize: job.rawCompanySize ?? null,
        rawEmployeeCount: job.rawEmployeeCount ?? null,
      });
    } else {
      entry.jobs.push(job);
      if (!entry.website && job.companyWebsite) entry.website = job.companyWebsite;
      if (!entry.linkedinUrl && job.companyLinkedinUrl) {
        entry.linkedinUrl = job.companyLinkedinUrl;
      }
      if (!entry.rawCompanySize && job.rawCompanySize) {
        entry.rawCompanySize = job.rawCompanySize;
      }
      if (!entry.rawEmployeeCount && job.rawEmployeeCount) {
        entry.rawEmployeeCount = job.rawEmployeeCount;
      }
    }
  }

  // 3. Look up existing CompanyLeads by normalizedName BEFORE calling Gemini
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

  const newCompaniesToClassify = new Map<
    string,
    {
      displayCompanyName: string;
      jobs: ApifyJobItem[];
      website: string | null;
      linkedinUrl: string | null;
      rawCompanySize: string | null;
      rawEmployeeCount: number | null;
    }
  >();

  for (const [norm, group] of grouped.entries()) {
    const existing = existingByNorm.get(norm);
    if (existing?.isBlacklisted) {
      grouped.delete(norm);
      blacklistedSkipped += 1;
      continue;
    }

    if (!existing) {
      newCompaniesToClassify.set(norm, group);
    } else {
      // Also deduplicate jobs matching existing (company, location, title)
      const existingRoleLocKeys = new Set(
        existing.jobSignals.map(
          (s) => `${s.jobTitle.toLowerCase().trim()}::${s.location.toLowerCase().trim()}`
        )
      );
      const filteredNewJobs = group.jobs.filter((j) => {
        const key = `${j.jobTitle.toLowerCase().trim()}::${j.location.toLowerCase().trim()}`;
        if (existingRoleLocKeys.has(key)) {
          duplicatesSkipped += 1;
          return false;
        }
        return true;
      });
      group.jobs = filteredNewJobs;
      if (group.jobs.length === 0) {
        grouped.delete(norm);
      }
    }
  }

  if (grouped.size === 0) {
    await appendRunLog(params.searchRunId, {
      level: "INFO",
      source: "FILTER",
      message: `All candidate companies skipped (${duplicatesSkipped} duplicate job(s), ${blacklistedSkipped} blacklisted company/companies).`,
      meta: { duplicatesSkipped, blacklistedSkipped },
    });
    return {
      touchedLeadIds: [],
      consultanciesFiltered: 0,
      blacklistedSkipped,
      companiesUpserted: 0,
      directCompaniesCount: 0,
      duplicatesSkipped,
      warnings,
    };
  }

  await appendRunLog(params.searchRunId, {
    level: "INFO",
    source: "FILTER",
    message: `Deduplicated ${freshJobs.length} fresh job(s) into ${grouped.size} candidate company group(s) (${newCompaniesToClassify.size} net-new to classify, ${duplicatesSkipped} duplicates skipped, ${blacklistedSkipped} blacklisted).`,
    meta: {
      freshJobsCount: freshJobs.length,
      candidateCompaniesCount: grouped.size,
      newCompaniesToClassify: newCompaniesToClassify.size,
      duplicatesSkipped,
      blacklistedSkipped,
    },
  });

  // 4. Lightweight AI classification ONLY for genuinely NEW companies
  const aiQualifications = new Map<string, RawCompanyQualification>();
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const activeModel = params.model
    ? resolveGeminiModel(params.model)
    : GEMINI_FAST_MODEL;

  if (newCompaniesToClassify.size > 0) {
    if (apiKey && apiKey !== "your-gemini-api-key-here") {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const entries = Array.from(newCompaniesToClassify.entries());
        const chunkSize = 20;

        for (let i = 0; i < entries.length; i += chunkSize) {
          const batch = entries.slice(i, i + chunkSize);
          const summaryPayload = batch.map(([norm, val]) => ({
            normalizedName: norm,
            companyName: val.displayCompanyName,
            website: val.website,
            openRoles: val.jobs.slice(0, 4).map((j) => ({
              title: j.jobTitle,
              location: j.location,
              urgency: j.urgencySignals,
              snippet: j.descriptionSnippet?.slice(0, 180),
            })),
          }));

          const prompt = `Classify these newly discovered hiring companies into canonical industry domains and detect third-party staffing/recruitment consultancies.

Allowed industryDomain values (choose exact string):
${CANONICAL_INDUSTRY_DOMAINS.map((d) => `- "${d}"`).join("\n")}

Rules:
1. Set isConsultancy=true if the company is a staffing agency, placement consultancy, recruitment firm, manpower agency, or blind hiring ad. Set isConsultancy=false ONLY for direct employers.
2. Assign the best matching canonical industryDomain from the list above (fallback hint from search: "${
            params.industryDomain || "Other"
          }").
3. Infer industry, approximate employeeCount (integer) and companySize ("1-50", "51-200", "201-500", "501-1000", "1001-3000", or "3000+" for large MNCs/enterprises), website, clean domain, and urgencySummary if evident.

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
                temperature: 0.1,
              },
            });

            const usage = response.usageMetadata;
            const tokensSent = usage?.promptTokenCount ?? 0;
            const tokensReceived =
              (usage?.candidatesTokenCount ?? 0) +
              (usage?.thoughtsTokenCount ?? 0);
            const totalTokens =
              usage?.totalTokenCount ?? tokensSent + tokensReceived;

            await recordApiUsage({
              provider: "gemini",
              operation: "classifyDomainAndConsultancy",
              modelOrActor: activeModel,
              status: "SUCCESS",
              tokensSent,
              tokensReceived,
              totalTokens,
              unitsCount: batch.length,
              durationMs: Date.now() - startedAt,
              searchRunId: params.searchRunId,
              userId: params.triggeredByUserId ?? null,
            });

            const parsed = JSON.parse(
              response.text || "{}"
            ) as RawGeminiQualificationResponse;
            for (const item of parsed.companies ?? []) {
              if (item.normalizedName) {
                aiQualifications.set(item.normalizedName, item);
              }
            }
            await appendRunLog(params.searchRunId, {
              level: "INFO",
              source: "FILTER",
              message: `Gemini (${activeModel}) classified ${batch.length} new company/companies in ${Date.now() - startedAt}ms (${totalTokens} tokens).`,
              meta: {
                model: activeModel,
                batchCount: batch.length,
                tokensSent,
                tokensReceived,
                totalTokens,
              },
            });
          } catch (batchErr) {
            const msg =
              batchErr instanceof Error ? batchErr.message : String(batchErr);
            await recordApiUsage({
              provider: "gemini",
              operation: "classifyDomainAndConsultancy",
              modelOrActor: activeModel,
              status: "ERROR",
              unitsCount: batch.length,
              durationMs: Date.now() - startedAt,
              errorMessage: msg,
              searchRunId: params.searchRunId,
              userId: params.triggeredByUserId ?? null,
            });
            await appendRunLog(params.searchRunId, {
              level: "ERROR",
              source: "FILTER",
              message: `Gemini (${activeModel}) classification failed: ${msg}`,
              meta: { model: activeModel, batchCount: batch.length, error: msg },
            });
            throw batchErr;
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        warnings.push(`Gemini classification fallback used: ${msg}`);
        await recordAppLog({
          level: "ERROR",
          source: "gemini",
          message: `Gemini domain classification error (${activeModel}): ${msg}`,
          metadata: { searchRunId: params.searchRunId, model: activeModel },
        });
      }
    } else {
      warnings.push(
        "GEMINI_API_KEY is not configured; using deterministic consultancy filtering and domain fallback."
      );
    }
  }

  let consultanciesFiltered = 0;
  let companiesUpserted = 0;
  let directCompaniesCount = 0;
  const touchedLeadIds: string[] = [];
  const MAX_NET_NEW_COMPANIES_PER_RUN = Math.max(
    1,
    params.maxNetNewCompanies ?? 100
  );

  for (const [norm, group] of grouped.entries()) {
    const existing = existingByNorm.get(norm);
    if (!existing && companiesUpserted >= MAX_NET_NEW_COMPANIES_PER_RUN) {
      break;
    }
    const aiInfo = aiQualifications.get(norm);

    const detectedConsultancy = existing
      ? existing.isConsultancy
      : Boolean(aiInfo?.isConsultancy) ||
        isLikelyConsultancy(group.displayCompanyName, aiInfo?.industry);

    if (detectedConsultancy && params.excludeConsultancies) {
      consultanciesFiltered += 1;
      continue;
    }

    const sizeCheck = isCompanyAllowedBySizeTiers({
      companyName: group.displayCompanyName,
      employeeCount:
        aiInfo?.employeeCount ??
        group.rawEmployeeCount ??
        existing?.employeeCount,
      companySizeLabel:
        aiInfo?.companySize ??
        group.rawCompanySize ??
        existing?.companySizeLabel ??
        existing?.companySize,
      tiers: params.companySizeTiers,
    });
    if (!sizeCheck.allowed) {
      await appendRunLog(params.searchRunId, {
        level: "INFO",
        source: "FILTER",
        message: `[SIZE-FILTER] Dropped ${group.displayCompanyName} (${
          sizeCheck.reason || "outside selected tiers"
        })`,
        meta: {
          company: group.displayCompanyName,
          employeeCount: sizeCheck.employeeCount,
          reason: sizeCheck.reason,
        },
      });
      continue;
    }

    const parsedSize = {
      employeeCount: sizeCheck.employeeCount,
      companySizeLabel: sizeCheck.companySizeLabel,
    };

    directCompaniesCount += 1;

    const website = aiInfo?.website || group.website || existing?.website || null;
    const domain =
      aiInfo?.domain?.toLowerCase().trim() ||
      extractDomainFromUrl(website) ||
      existing?.domain ||
      null;

    const resolvedDomain = existing
      ? resolveCanonicalDomain(existing.industryDomain || params.industryDomain)
      : resolveCanonicalDomain(aiInfo?.industryDomain || params.industryDomain);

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

    let companyLeadId: string;

    const updateExistingLead = async (target: {
      id: string;
      website: string | null;
      domain: string | null;
      linkedinUrl: string | null;
      companySize: string | null;
      employeeCount: number | null;
      companySizeLabel: string | null;
    }) => {
      await prisma.companyLead.update({
        where: { id: target.id },
        data: {
          website: website ?? target.website,
          domain: domain ?? target.domain,
          linkedinUrl: group.linkedinUrl ?? target.linkedinUrl,
          companySize:
            target.companySize ??
            aiInfo?.companySize ??
            parsedSize.companySizeLabel ??
            null,
          employeeCount: target.employeeCount ?? parsedSize.employeeCount,
          companySizeLabel:
            target.companySizeLabel ?? parsedSize.companySizeLabel,
          leadScore,
          ...(params.triggeredByUserId
            ? { updatedByUserId: params.triggeredByUserId }
            : {}),
        },
      });
    };

    if (!existing) {
      try {
        const created = await prisma.companyLead.create({
          data: {
            companyName: group.displayCompanyName,
            normalizedName: norm,
            website,
            domain,
            linkedinUrl: group.linkedinUrl,
            industry: aiInfo?.industry ?? null,
            industryDomain: resolvedDomain,
            companySize:
              aiInfo?.companySize ??
              parsedSize.companySizeLabel ??
              group.rawCompanySize ??
              null,
            employeeCount: parsedSize.employeeCount,
            companySizeLabel: parsedSize.companySizeLabel,
            isConsultancy: detectedConsultancy,
            leadScore,
            outreachPitch: "",
            createdByUserId: params.triggeredByUserId ?? null,
            updatedByUserId: params.triggeredByUserId ?? null,
          },
        });
        companyLeadId = created.id;
        companiesUpserted += 1;

        await recordActivityLog({
          userId: params.triggeredByUserId ?? null,
          companyLeadId,
          action: "LEAD_CREATED",
          details: `Discovered ${group.displayCompanyName} (${resolvedDomain}) with ${group.jobs.length} job signal(s).`,
          metadata: {
            searchRunId: params.searchRunId,
            industryDomain: resolvedDomain,
          },
        });
      } catch (createErr) {
        const isUniqueViolation =
          createErr instanceof Prisma.PrismaClientKnownRequestError &&
          createErr.code === "P2002";
        if (!isUniqueViolation) {
          throw createErr;
        }
        // Concurrent worker/run created this normalizedName during AI classification
        const racedExisting = await prisma.companyLead.findUnique({
          where: { normalizedName: norm },
          select: {
            id: true,
            isBlacklisted: true,
            website: true,
            domain: true,
            linkedinUrl: true,
            companySize: true,
            employeeCount: true,
            companySizeLabel: true,
          },
        });
        if (!racedExisting) {
          throw createErr;
        }
        if (racedExisting.isBlacklisted) {
          continue;
        }
        await updateExistingLead(racedExisting);
        companyLeadId = racedExisting.id;
      }
    } else {
      await updateExistingLead(existing);
      companyLeadId = existing.id;
    }

    for (const job of group.jobs) {
      const jobUpdateData = {
        urgencySignals: job.urgencySignals,
        postedTimeframe: job.postedTimeframe,
        postedAt: job.postedAt,
        salaryText: job.salaryText,
        jobPosterName: job.jobPosterName,
        jobPosterProfileUrl: job.jobPosterProfileUrl,
      };
      try {
        await prisma.jobSignal.upsert({
          where: { jobUrl: job.jobUrl },
          update: jobUpdateData,
          create: {
            companyLeadId,
            jobTitle: job.jobTitle,
            location: job.location,
            portalSource: job.portalSource,
            jobUrl: job.jobUrl,
            ...jobUpdateData,
          },
        });
      } catch (jobErr) {
        const isUniqueViolation =
          jobErr instanceof Prisma.PrismaClientKnownRequestError &&
          jobErr.code === "P2002";
        if (!isUniqueViolation) {
          throw jobErr;
        }
        await prisma.jobSignal.update({
          where: { jobUrl: job.jobUrl },
          data: jobUpdateData,
        });
      }

      // Step 1 direct capture: save any recruiter name, verified LinkedIn, email, or phone already present in job payload
      const validPosterUrl = isValidDirectLinkedInProfileUrl(
        job.jobPosterProfileUrl
      );
      if (
        job.jobPosterName ||
        validPosterUrl ||
        job.posterEmail ||
        job.posterPhone
      ) {
        const posterFullName =
          job.jobPosterName?.trim() || "HR / Hiring Contact";
        const existingDm = await prisma.decisionMaker.findFirst({
          where: {
            companyLeadId,
            OR: [
              ...(job.posterEmail ? [{ email: job.posterEmail }] : []),
              ...(validPosterUrl
                ? [{ linkedinProfileUrl: validPosterUrl }]
                : []),
              { fullName: { equals: posterFullName, mode: "insensitive" } },
            ],
          },
        });

        if (!existingDm) {
          await prisma.decisionMaker.create({
            data: {
              companyLeadId,
              fullName: posterFullName,
              designation: "HR / Hiring Lead",
              email: job.posterEmail ?? null,
              emailStatus: job.posterEmail ? "scraped_verified" : null,
              phoneOrWhatsapp: job.posterPhone ?? null,
              phoneSource: job.posterPhone ? "JOB_LISTING_CAPTURE" : null,
              phoneRevealStatus: job.posterPhone ? "REVEALED" : "NOT_REQUESTED",
              linkedinProfileUrl: validPosterUrl,
              confidenceNote: `Step 1: Captured from ${job.portalSource} job listing`,
            },
          });
        } else {
          await prisma.decisionMaker.update({
            where: { id: existingDm.id },
            data: {
              email: existingDm.email || job.posterEmail || null,
              emailStatus:
                existingDm.emailStatus ||
                (job.posterEmail ? "scraped_verified" : null),
              phoneOrWhatsapp:
                existingDm.phoneOrWhatsapp || job.posterPhone || null,
              phoneSource:
                existingDm.phoneSource ||
                (job.posterPhone ? "JOB_LISTING_CAPTURE" : null),
              phoneRevealStatus:
                existingDm.phoneOrWhatsapp || job.posterPhone
                  ? "REVEALED"
                  : existingDm.phoneRevealStatus,
              linkedinProfileUrl:
                existingDm.linkedinProfileUrl || validPosterUrl,
            },
          });
        }
      }
    }

    touchedLeadIds.push(companyLeadId);
  }

  await appendRunLog(params.searchRunId, {
    level: "SUCCESS",
    source: "DB_SAVE",
    message: `Persisted ${companiesUpserted} net-new direct company lead(s) (${touchedLeadIds.length} total touched); dropped ${consultanciesFiltered} consultancy/staffing agency(ies) and ${duplicatesSkipped} duplicate(s).`,
    meta: {
      companiesUpserted,
      directCompaniesCount,
      touchedLeadCount: touchedLeadIds.length,
      consultanciesFiltered,
      blacklistedSkipped,
      duplicatesSkipped,
      capLimit: MAX_NET_NEW_COMPANIES_PER_RUN,
    },
  });

  return {
    touchedLeadIds,
    consultanciesFiltered,
    blacklistedSkipped,
    companiesUpserted,
    directCompaniesCount,
    duplicatesSkipped,
    warnings,
  };
}
