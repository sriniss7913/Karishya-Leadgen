import { promises as dns } from "node:dns";
import { PhoneRevealStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { calculateLeadScore, hasUrgencySignal } from "@/lib/normalize";
import { recordApiUsage, recordAppLog } from "@/lib/telemetry";

const APOLLO_BASE_URL = "https://api.apollo.io/api/v1";
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const TARGET_HR_TITLES = [
  "Talent Acquisition",
  "HR Manager",
  "Human Resources",
  "Recruiter",
  "Founder",
  "Co-Founder",
  "VP Engineering",
];

interface ApolloPerson {
  id?: string;
  first_name?: string;
  last_name?: string;
  name?: string;
  title?: string;
  email?: string | null;
  email_status?: string | null;
  linkedin_url?: string | null;
  phone_numbers?: Array<{
    raw_number?: string;
    sanitized_number?: string;
    type?: string;
  }>;
  organization?: {
    primary_domain?: string;
    website_url?: string;
    linkedin_url?: string;
    industry?: string;
    estimated_num_employees?: number;
  };
}

export interface ApolloEnrichResult {
  companyName: string;
  cached: boolean;
  skipped: boolean;
  decisionMakersAdded: number;
  leadScore: number;
  warning?: string;
}

function getApolloHeaders(): Record<string, string> | null {
  const apiKey = process.env.APOLLO_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    "Content-Type": "application/json",
    "Cache-Control": "no-cache",
    "x-api-key": apiKey,
  };
}

/**
 * Validates email domain MX records via Node's native dns.promises.resolveMx().
 */
export async function validateEmailMx(
  email: string | null | undefined,
  apolloEmailStatus?: string | null,
  searchRunId?: string
): Promise<{ email: string | null; emailStatus: string }> {
  if (!email || !email.includes("@")) {
    return { email: null, emailStatus: "unverified" };
  }

  const cleanEmail = email.trim().toLowerCase();
  const domain = cleanEmail.split("@")[1];
  if (!domain) {
    return { email: null, emailStatus: "unverified" };
  }

  const startedAt = Date.now();
  try {
    const records = await dns.resolveMx(domain);
    await recordApiUsage({
      provider: "dns_mx",
      operation: "resolveMx",
      modelOrActor: domain,
      status: "SUCCESS",
      unitsCount: Array.isArray(records) ? records.length : 0,
      durationMs: Date.now() - startedAt,
      searchRunId,
    });
    if (Array.isArray(records) && records.length > 0) {
      const isApolloVerified =
        apolloEmailStatus?.toLowerCase() === "verified";
      return {
        email: cleanEmail,
        emailStatus: isApolloVerified ? "verified" : "mx_valid",
      };
    }
    return { email: null, emailStatus: "unverified" };
  } catch (err) {
    await recordApiUsage({
      provider: "dns_mx",
      operation: "resolveMx",
      modelOrActor: domain,
      status: "ERROR",
      durationMs: Date.now() - startedAt,
      errorMessage: err instanceof Error ? err.message : String(err),
      searchRunId,
    });
    return { email: null, emailStatus: "unverified" };
  }
}

async function apolloPost<T>(
  path: string,
  body: Record<string, unknown>,
  headers: Record<string, string>,
  meta?: { operation?: string; searchRunId?: string }
): Promise<T> {
  const startedAt = Date.now();
  const operation = meta?.operation ?? path;

  try {
    const res = await fetch(`${APOLLO_BASE_URL}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      const msg = `Apollo ${path} failed (${res.status}): ${errText.slice(0, 200)}`;
      await recordApiUsage({
        provider: "apollo",
        operation,
        modelOrActor: path,
        status: "ERROR",
        httpStatus: res.status,
        durationMs: Date.now() - startedAt,
        errorMessage: msg,
        searchRunId: meta?.searchRunId,
      });
      await recordAppLog({
        level: "ERROR",
        source: "apollo",
        message: msg,
        metadata: { path, status: res.status, searchRunId: meta?.searchRunId },
      });
      throw new Error(msg);
    }

    const json = (await res.json()) as T & {
      people?: unknown[];
      person?: unknown;
    };
    const unitsCount = Array.isArray(json.people)
      ? json.people.length
      : json.person
      ? 1
      : 0;

    await recordApiUsage({
      provider: "apollo",
      operation,
      modelOrActor: path,
      status: "SUCCESS",
      httpStatus: res.status,
      unitsCount,
      durationMs: Date.now() - startedAt,
      searchRunId: meta?.searchRunId,
    });

    return json;
  } catch (err) {
    // Only record network-level errors here (HTTP !ok already recorded above)
    if (err instanceof Error && !err.message.startsWith(`Apollo ${path} failed`)) {
      await recordApiUsage({
        provider: "apollo",
        operation,
        modelOrActor: path,
        status: "ERROR",
        durationMs: Date.now() - startedAt,
        errorMessage: err.message,
        searchRunId: meta?.searchRunId,
      });
      await recordAppLog({
        level: "ERROR",
        source: "apollo",
        message: `Apollo ${path} network error: ${err.message}`,
        metadata: { path, searchRunId: meta?.searchRunId },
      });
    }
    throw err;
  }
}

async function recalculateLeadScore(companyLeadId: string): Promise<number> {
  const refreshed = await prisma.companyLead.findUniqueOrThrow({
    where: { id: companyLeadId },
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

  await prisma.companyLead.update({
    where: { id: companyLeadId },
    data: { leadScore },
  });

  return leadScore;
}

/**
 * Enriches a CompanyLead via Apollo.io (30-day cached) + MX hygiene.
 */
export async function enrichCompanyViaApollo(
  companyLeadId: string,
  options?: { force?: boolean; searchRunId?: string }
): Promise<ApolloEnrichResult> {
  const lead = await prisma.companyLead.findUnique({
    where: { id: companyLeadId },
    include: {
      jobSignals: { orderBy: { discoveredAt: "desc" } },
      decisionMakers: true,
    },
  });

  if (!lead) {
    throw new Error(`CompanyLead not found: ${companyLeadId}`);
  }

  // 30-day cache check
  if (
    !options?.force &&
    lead.lastEnrichedAt &&
    Date.now() - lead.lastEnrichedAt.getTime() < THIRTY_DAYS_MS &&
    lead.decisionMakers.length > 0
  ) {
    return {
      companyName: lead.companyName,
      cached: true,
      skipped: false,
      decisionMakersAdded: 0,
      leadScore: lead.leadScore,
    };
  }

  const headers = getApolloHeaders();
  if (!headers) {
    return {
      companyName: lead.companyName,
      cached: false,
      skipped: true,
      decisionMakersAdded: 0,
      leadScore: lead.leadScore,
      warning: "APOLLO_API_KEY is not configured; skipped Apollo enrichment.",
    };
  }

  const matchedPeople: ApolloPerson[] = [];

  // Step 1: Direct Poster Match if jobPosterName was captured
  const posterSignal = lead.jobSignals.find((j) =>
    Boolean(j.jobPosterName?.trim())
  );
  if (posterSignal?.jobPosterName) {
    try {
      const matchRes = await apolloPost<{ person?: ApolloPerson }>(
        "/people/match",
        {
          name: posterSignal.jobPosterName,
          organization_name: lead.companyName,
          ...(posterSignal.jobPosterProfileUrl
            ? { linkedin_url: posterSignal.jobPosterProfileUrl }
            : {}),
          reveal_personal_emails: true,
        },
        headers,
        { operation: "/people/match (poster)", searchRunId: options?.searchRunId }
      );
      if (matchRes.person) {
        matchedPeople.push(matchRes.person);
      }
    } catch (err) {
      console.warn(
        `[Apollo] Poster match failed for ${lead.companyName}:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  // Step 2: Company HR Search via mixed_people/api_search + people/match for top 2
  if (matchedPeople.length === 0) {
    const searchPayload: Record<string, unknown> = {
      person_titles: TARGET_HR_TITLES,
      page: 1,
      per_page: 5,
    };

    if (lead.domain) {
      searchPayload.q_organization_domains = lead.domain;
    } else {
      searchPayload.q_organization_name = lead.companyName;
    }

    const searchRes = await apolloPost<{ people?: ApolloPerson[] }>(
      "/mixed_people/api_search",
      searchPayload,
      headers,
      {
        operation: "/mixed_people/api_search",
        searchRunId: options?.searchRunId,
      }
    );

    const candidates = (searchRes.people ?? []).slice(0, 2);
    for (const candidate of candidates) {
      try {
        const matchBody: Record<string, unknown> = {
          reveal_personal_emails: true,
        };
        if (candidate.id) {
          matchBody.id = candidate.id;
        } else {
          matchBody.name =
            candidate.name ||
            `${candidate.first_name ?? ""} ${candidate.last_name ?? ""}`.trim();
          matchBody.organization_name = lead.companyName;
          if (candidate.linkedin_url) {
            matchBody.linkedin_url = candidate.linkedin_url;
          }
        }

        const enrichedRes = await apolloPost<{ person?: ApolloPerson }>(
          "/people/match",
          matchBody,
          headers,
          { operation: "/people/match (enrich)", searchRunId: options?.searchRunId }
        );
        if (enrichedRes.person) {
          matchedPeople.push(enrichedRes.person);
        } else {
          matchedPeople.push(candidate);
        }
      } catch {
        matchedPeople.push(candidate);
      }
    }
  }

  let decisionMakersAdded = 0;
  let inferredDomain = lead.domain;
  let inferredWebsite = lead.website;
  let inferredLinkedin = lead.linkedinUrl;
  let inferredIndustry = lead.industry;
  let inferredSize = lead.companySize;

  for (const person of matchedPeople) {
    const fullName =
      person.name?.trim() ||
      `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim();
    if (!fullName) continue;

    if (!inferredDomain && person.organization?.primary_domain) {
      inferredDomain = person.organization.primary_domain;
    }
    if (!inferredWebsite && person.organization?.website_url) {
      inferredWebsite = person.organization.website_url;
    }
    if (!inferredLinkedin && person.organization?.linkedin_url) {
      inferredLinkedin = person.organization.linkedin_url;
    }
    if (!inferredIndustry && person.organization?.industry) {
      inferredIndustry = person.organization.industry;
    }
    if (!inferredSize && person.organization?.estimated_num_employees) {
      inferredSize = `~${person.organization.estimated_num_employees} employees`;
    }

    const { email, emailStatus } = await validateEmailMx(
      person.email,
      person.email_status,
      options?.searchRunId
    );

    const sanitizedPhone =
      person.phone_numbers?.[0]?.sanitized_number ||
      person.phone_numbers?.[0]?.raw_number ||
      null;

    const existingDm = person.id
      ? await prisma.decisionMaker.findUnique({
          where: { apolloPersonId: person.id },
        })
      : await prisma.decisionMaker.findFirst({
          where: {
            companyLeadId: lead.id,
            fullName: { equals: fullName, mode: "insensitive" },
          },
        });

    if (existingDm) {
      await prisma.decisionMaker.update({
        where: { id: existingDm.id },
        data: {
          designation: person.title?.trim() || existingDm.designation,
          email: email ?? existingDm.email,
          emailStatus: email ? emailStatus : existingDm.emailStatus,
          linkedinProfileUrl:
            person.linkedin_url?.trim() || existingDm.linkedinProfileUrl,
          apolloPersonId: person.id ?? existingDm.apolloPersonId,
          ...(sanitizedPhone
            ? {
                phoneOrWhatsapp: sanitizedPhone,
                phoneSource: "APOLLO",
                phoneRevealStatus: PhoneRevealStatus.REVEALED,
              }
            : {}),
        },
      });
    } else {
      await prisma.decisionMaker.create({
        data: {
          companyLeadId: lead.id,
          fullName,
          designation: person.title?.trim() || "HR / Talent Acquisition",
          email,
          emailStatus,
          phoneOrWhatsapp: sanitizedPhone,
          phoneSource: sanitizedPhone ? "APOLLO" : null,
          phoneRevealStatus: sanitizedPhone
            ? PhoneRevealStatus.REVEALED
            : PhoneRevealStatus.NOT_REQUESTED,
          linkedinProfileUrl: person.linkedin_url?.trim() || null,
          apolloPersonId: person.id ?? null,
          confidenceNote: `Apollo.io (${emailStatus})`,
        },
      });
      decisionMakersAdded += 1;
    }
  }

  await prisma.companyLead.update({
    where: { id: lead.id },
    data: {
      domain: inferredDomain,
      website: inferredWebsite,
      linkedinUrl: inferredLinkedin,
      industry: inferredIndustry,
      companySize: inferredSize,
      lastEnrichedAt: new Date(),
    },
  });

  const leadScore = await recalculateLeadScore(lead.id);

  return {
    companyName: lead.companyName,
    cached: false,
    skipped: false,
    decisionMakersAdded,
    leadScore,
  };
}

/**
 * Triggers an async Apollo phone reveal for a DecisionMaker with webhook callback.
 */
export async function triggerPhoneRevealForDecisionMaker(
  decisionMakerId: string,
  baseAppUrl: string
): Promise<{
  status: PhoneRevealStatus;
  phoneOrWhatsapp: string | null;
  warning?: string;
}> {
  const dm = await prisma.decisionMaker.findUnique({
    where: { id: decisionMakerId },
    include: { companyLead: true },
  });

  if (!dm) {
    throw new Error(`DecisionMaker not found: ${decisionMakerId}`);
  }

  if (dm.phoneOrWhatsapp && dm.phoneRevealStatus === PhoneRevealStatus.REVEALED) {
    return {
      status: PhoneRevealStatus.REVEALED,
      phoneOrWhatsapp: dm.phoneOrWhatsapp,
    };
  }

  const headers = getApolloHeaders();
  if (!headers) {
    return {
      status: dm.phoneRevealStatus,
      phoneOrWhatsapp: dm.phoneOrWhatsapp,
      warning: "APOLLO_API_KEY is not configured; cannot reveal phone number.",
    };
  }

  const webhookUrl = `${baseAppUrl.replace(/\/$/, "")}/api/webhooks/apollo?decisionMakerId=${encodeURIComponent(
    dm.id
  )}`;

  const payload: Record<string, unknown> = {
    reveal_phone_number: true,
    webhook_url: webhookUrl,
  };

  if (dm.apolloPersonId) {
    payload.id = dm.apolloPersonId;
  } else {
    payload.name = dm.fullName;
    payload.organization_name = dm.companyLead.companyName;
    if (dm.linkedinProfileUrl) payload.linkedin_url = dm.linkedinProfileUrl;
    if (dm.email) payload.email = dm.email;
  }

  const res = await apolloPost<{ person?: ApolloPerson }>(
    "/people/match",
    payload,
    headers,
    { operation: "/people/match (phone_reveal)" }
  );

  const immediateNumber =
    res.person?.phone_numbers?.[0]?.sanitized_number ||
    res.person?.phone_numbers?.[0]?.raw_number ||
    null;

  if (immediateNumber) {
    await prisma.decisionMaker.update({
      where: { id: dm.id },
      data: {
        phoneOrWhatsapp: immediateNumber,
        phoneSource: "APOLLO",
        phoneRevealStatus: PhoneRevealStatus.REVEALED,
        apolloPersonId: res.person?.id ?? dm.apolloPersonId,
      },
    });
    await recalculateLeadScore(dm.companyLeadId);
    return {
      status: PhoneRevealStatus.REVEALED,
      phoneOrWhatsapp: immediateNumber,
    };
  }

  await prisma.decisionMaker.update({
    where: { id: dm.id },
    data: {
      phoneRevealStatus: PhoneRevealStatus.PENDING_WEBHOOK,
      apolloPersonId: res.person?.id ?? dm.apolloPersonId,
    },
  });

  return {
    status: PhoneRevealStatus.PENDING_WEBHOOK,
    phoneOrWhatsapp: null,
  };
}
