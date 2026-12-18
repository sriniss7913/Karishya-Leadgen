import { promises as dns } from "node:dns";
import net from "node:net";
import { ApifyClient } from "apify-client";
import { ApifyDeepScanStatus, PhoneRevealStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  calculateLeadScore,
  hasUrgencySignal,
  isAllowedSeniorDecisionMaker,
  isValidDirectLinkedInProfileUrl,
  normalizeCompanyName,
  normalizeIndianPhone,
} from "@/lib/normalize";

export { normalizeIndianPhone };
import { formatInrFromUsd } from "@/lib/utils";
import { getProviderApiKeys } from "@/lib/settings";
import { recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { groundCompanyContactsWithGemini } from "@/services/geminiService";
import { appendRunLog } from "@/services/runLogger";

const APIFY_HARVEST_EMPLOYEES_ACTOR =
  process.env.APIFY_HARVEST_EMPLOYEES_ACTOR?.trim() ||
  "harvestapi/linkedin-company-employees";

const APIFY_GOOGLE_MAPS_ACTOR =
  process.env.APIFY_GOOGLE_MAPS_ACTOR?.trim() ||
  "compass/crawler-google-places";

const VERIFIED_EMAIL_STATUSES = new Set([
  "apify_verified",
  "scraped_verified",
  "smtp_verified",
  "verified",
]);

const IGNORED_EMAIL_LOCAL_PARTS = new Set([
  "noreply",
  "no-reply",
  "donotreply",
  "do-not-reply",
  "mailer-daemon",
  "postmaster",
  "privacy",
  "legal",
  "support",
]);

const IGNORED_EMAIL_DOMAINS = new Set([
  "example.com",
  "sentry.io",
  "wixpress.com",
  "w3.org",
  "schema.org",
  "linkedin.com",
  "indeed.com",
  "naukri.com",
  "shine.com",
]);

export interface ContactEnrichmentTierResult {
  companyName: string;
  status: ApifyDeepScanStatus;
  skippedTier2: boolean;
  didTriggerApify?: boolean;
  hasDirectContact: boolean;
  decisionMakersUpdated: number;
  leadScore: number;
  error?: string | null;
}

export function hasVerifiedDirectContact(
  decisionMakers: Array<{
    email?: string | null;
    emailStatus?: string | null;
    phoneOrWhatsapp?: string | null;
  }>
): boolean {
  return decisionMakers.some((dm) => {
    const hasPhone = Boolean(dm.phoneOrWhatsapp?.trim());
    const hasVerifiedEmail =
      Boolean(dm.email?.trim()) &&
      Boolean(
        dm.emailStatus && VERIFIED_EMAIL_STATUSES.has(dm.emailStatus.toLowerCase())
      );
    return hasPhone || hasVerifiedEmail;
  });
}

export function hasBothVerifiedEmailAndPhone(
  decisionMakers: Array<{
    email?: string | null;
    emailStatus?: string | null;
    phoneOrWhatsapp?: string | null;
  }>
): boolean {
  const hasVerifiedEmail = decisionMakers.some(
    (dm) =>
      Boolean(dm.email?.trim()) &&
      Boolean(
        dm.emailStatus && VERIFIED_EMAIL_STATUSES.has(dm.emailStatus.toLowerCase())
      )
  );
  const hasPhone = decisionMakers.some((dm) => Boolean(dm.phoneOrWhatsapp?.trim()));
  return hasVerifiedEmail && hasPhone;
}

async function recalculateCompanyLeadScore(companyLeadId: string): Promise<number> {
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

async function resolveMxRecords(
  domain: string,
  searchRunId?: string
): Promise<string[]> {
  const startedAt = Date.now();
  try {
    const records = await dns.resolveMx(domain);
    const sorted = [...records]
      .sort((a, b) => a.priority - b.priority)
      .map((r) => r.exchange);

    await recordApiUsage({
      provider: "dns_mx",
      operation: "resolveMx",
      modelOrActor: domain,
      status: "SUCCESS",
      unitsCount: sorted.length,
      durationMs: Date.now() - startedAt,
      searchRunId,
    });
    return sorted;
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
    return [];
  }
}

function smtpCommandProbe(
  mxHost: string,
  targetEmail: string
): Promise<{ accepted: boolean; code: number | null }> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: mxHost, port: 25 });
    let step = 0;
    let buffer = "";
    let settled = false;

    const finish = (accepted: boolean, code: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ accepted, code });
    };

    const timer = setTimeout(() => finish(false, null), 3500);
    socket.on("error", () => {
      clearTimeout(timer);
      finish(false, null);
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (!buffer.includes("\n")) return;

      const lines = buffer.trim().split(/\r?\n/);
      const last = lines[lines.length - 1] || "";
      const codeMatch = last.match(/^(\d{3})\s/);
      if (!codeMatch) return;
      const code = Number.parseInt(codeMatch[1], 10);
      buffer = "";

      if (step === 0 && code === 220) {
        step = 1;
        socket.write("EHLO karishya-leadgen.local\r\n");
      } else if (step === 1 && code >= 200 && code < 300) {
        step = 2;
        socket.write("MAIL FROM:<verify@karishya-leadgen.local>\r\n");
      } else if (step === 2 && code >= 200 && code < 300) {
        step = 3;
        socket.write(`RCPT TO:<${targetEmail}>\r\n`);
      } else if (step === 3) {
        clearTimeout(timer);
        socket.write("QUIT\r\n");
        finish(code >= 200 && code < 300, code);
      } else {
        clearTimeout(timer);
        finish(false, code);
      }
    });
  });
}

async function verifyEmailViaSmtp(
  mxHosts: string[],
  candidateEmail: string,
  domain: string
): Promise<boolean> {
  const primaryMx = mxHosts[0];
  if (!primaryMx) return false;

  try {
    // Reject catch-all servers by probing a random nonexistent mailbox first
    const bogusProbe = await smtpCommandProbe(
      primaryMx,
      `nonexistent-probe-${Date.now()}@${domain}`
    );
    if (bogusProbe.code === null || bogusProbe.accepted) {
      return false;
    }

    const targetProbe = await smtpCommandProbe(primaryMx, candidateEmail);
    return targetProbe.accepted;
  } catch {
    return false;
  }
}

function buildPatternEmails(fullName: string, domain: string): string[] {
  const parts = fullName
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return [];
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const candidates = last
    ? [`${first}.${last}@${domain}`, `${first}@${domain}`]
    : [`${first}@${domain}`];
  return Array.from(new Set(candidates));
}

async function crawlCompanyContactPages(baseUrlOrDomain: string): Promise<{
  emails: string[];
  phones: string[];
}> {
  const cleanBase = baseUrlOrDomain.startsWith("http")
    ? baseUrlOrDomain.replace(/\/$/, "")
    : `https://${baseUrlOrDomain.replace(/\/$/, "")}`;

  let parsedBase: URL;
  try {
    parsedBase = new URL(cleanBase);
  } catch {
    return { emails: [], phones: [] };
  }

  const candidateUrls = Array.from(
    new Set([
      `${parsedBase.origin}`,
      `${parsedBase.origin}/contact`,
      `${parsedBase.origin}/contact-us`,
      `${parsedBase.origin}/careers`,
    ])
  );

  const emails = new Set<string>();
  const mobilePhones: string[] = [];
  const landlinePhones: string[] = [];
  const seenPhoneDigits = new Set<string>();

  const pushPhoneCandidate = (raw: string) => {
    const norm = normalizeIndianPhone(raw);
    if (!norm || seenPhoneDigits.has(norm.digits10)) return;
    seenPhoneDigits.add(norm.digits10);
    if (norm.isWhatsAppLikely) {
      mobilePhones.push(norm.formatted);
    } else {
      landlinePhones.push(norm.formatted);
    }
  };

  const responses = await Promise.allSettled(
    candidateUrls.map(async (url) => {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 5000);
      try {
        const res = await fetch(url, {
          signal: ctrl.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (compatible; KarishyaLeadGenBot/1.0)",
            Accept: "text/html,application/xhtml+xml",
          },
        });
        if (!res.ok) return "";
        const text = await res.text();
        return text.slice(0, 80_000);
      } finally {
        clearTimeout(timeout);
      }
    })
  );

  for (const r of responses) {
    if (r.status !== "fulfilled" || !r.value) continue;
    const html = r.value;

    const emailMatches =
      html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
    for (const raw of emailMatches) {
      const email = raw.toLowerCase();
      const [local, dom] = email.split("@");
      if (!local || !dom) continue;
      if (IGNORED_EMAIL_LOCAL_PARTS.has(local)) continue;
      if (IGNORED_EMAIL_DOMAINS.has(dom)) continue;
      if (/\.(png|jpg|jpeg|gif|svg|webp|css|js)$/i.test(dom)) continue;
      emails.add(email);
    }

    const waMatches = html.match(/https?:\/\/wa\.me\/(\d{10,15})/gi) ?? [];
    for (const wa of waMatches) {
      const digits = wa.replace(/\D/g, "");
      if (digits.length >= 10) pushPhoneCandidate(`+${digits}`);
    }

    const telHrefMatches = html.match(/href=["']tel:([^"']+)["']/gi) ?? [];
    for (const telHref of telHrefMatches) {
      const rawTel = telHref.replace(/^href=["']tel:/i, "").replace(/["']$/, "");
      pushPhoneCandidate(rawTel);
    }

    const mobileMatches =
      html.match(/(?:\+91[\s.-]?)?[6-9]\d{4}[\s.-]?\d{5}/g) ?? [];
    for (const t of mobileMatches) {
      pushPhoneCandidate(t);
    }

    const stdMatches =
      html.match(/(?:\+91[\s.-]?|0)\d{2,4}[\s.-]?\d{6,8}/g) ?? [];
    for (const t of stdMatches) {
      pushPhoneCandidate(t);
    }
  }

  // Prioritize valid Indian 10-digit WhatsApp-likely mobiles before STD landlines
  const orderedPhones = [...mobilePhones, ...landlinePhones];

  return {
    emails: Array.from(emails).slice(0, 5),
    phones: orderedPhones.slice(0, 3),
  };
}

function extractProfileContactFields(raw: Record<string, unknown>): {
  fullName: string | null;
  designation: string | null;
  linkedinUrl: string | null;
  email: string | null;
  phoneOrWhatsapp: string | null;
} {
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) {
      const v = raw[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return null;
  };

  let email = pick("email", "workEmail", "personalEmail", "emailAddress");
  if (!email && Array.isArray(raw.emails)) {
    const first = raw.emails.find((e) => typeof e === "string" && e.includes("@"));
    if (typeof first === "string") email = first.trim();
  }

  let phone = pick(
    "phone",
    "phoneNumber",
    "mobile",
    "mobileNumber",
    "whatsapp",
    "whatsappNumber"
  );
  if (!phone && Array.isArray(raw.phones)) {
    const first = raw.phones.find(
      (p) => typeof p === "string" && Boolean(normalizeIndianPhone(p))
    );
    if (typeof first === "string") phone = first.trim();
  }
  const normalizedPhone = normalizeIndianPhone(phone);

  const fullName =
    pick("fullName", "name") ||
    [pick("firstName"), pick("lastName")].filter(Boolean).join(" ").trim() ||
    null;

  let designation = pick("jobTitle", "position", "title", "headline", "occupation");
  if (!designation && Array.isArray(raw.currentPosition)) {
    const pos = raw.currentPosition[0] as Record<string, unknown> | undefined;
    if (pos && typeof pos.position === "string" && pos.position.trim()) {
      designation = pos.position.trim();
    } else if (pos && typeof pos.title === "string" && pos.title.trim()) {
      designation = pos.title.trim();
    }
  }
  const linkedinUrl = pick("linkedinUrl", "profileUrl", "url", "publicIdentifier");

  return {
    fullName,
    designation,
    linkedinUrl: isValidDirectLinkedInProfileUrl(linkedinUrl),
    email: email ? email.toLowerCase() : null,
    phoneOrWhatsapp: normalizedPhone ? normalizedPhone.formatted : null,
  };
}

/**
 * Step 2 helper: crawls homepage, /contact, /contact-us, /careers for public emails & +91 phones,
 * validates via DNS MX, and checks SMTP RCPT / pattern_mx_valid permutations for named decision makers.
 */
async function runWebsiteCrawlAndMxPatterns(
  companyLeadId: string,
  searchRunId?: string
): Promise<number> {
  const lead = await prisma.companyLead.findUnique({
    where: { id: companyLeadId },
    include: {
      decisionMakers: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!lead) return 0;

  let decisionMakersUpdated = 0;
  let websiteEmailFound: string | null = null;
  let websitePhoneFound: string | null = null;
  let smtpVerifiedCount = 0;
  const siteTarget = lead.website || lead.domain;
  let companyMxHosts: string[] = [];
  if (lead.domain) {
    companyMxHosts = await resolveMxRecords(lead.domain, searchRunId);
  }

  if (siteTarget) {
    const crawled = await crawlCompanyContactPages(siteTarget);
    let verifiedWebsiteEmail: string | null = null;
    for (const candidateEmail of crawled.emails) {
      const emailDomain = candidateEmail.split("@")[1];
      if (!emailDomain) continue;
      const mx =
        emailDomain === lead.domain
          ? companyMxHosts
          : await resolveMxRecords(emailDomain, searchRunId);
      if (mx.length > 0) {
        verifiedWebsiteEmail = candidateEmail;
        break;
      }
    }

    const scrapedPhone = crawled.phones[0] ?? null;
    websiteEmailFound = verifiedWebsiteEmail;
    websitePhoneFound = scrapedPhone;

    if (verifiedWebsiteEmail || scrapedPhone) {
      const existingDm = await prisma.decisionMaker.findFirst({
        where: { companyLeadId: lead.id },
        orderBy: { createdAt: "asc" },
      });

      if (existingDm) {
        await prisma.decisionMaker.update({
          where: { id: existingDm.id },
          data: {
            email: existingDm.email || verifiedWebsiteEmail,
            emailStatus:
              !existingDm.email && verifiedWebsiteEmail
                ? "scraped_verified"
                : existingDm.emailStatus,
            phoneOrWhatsapp: existingDm.phoneOrWhatsapp || scrapedPhone,
            phoneSource:
              !existingDm.phoneOrWhatsapp && scrapedPhone
                ? "WEBSITE_CRAWL"
                : existingDm.phoneSource,
            phoneRevealStatus:
              !existingDm.phoneOrWhatsapp && scrapedPhone
                ? PhoneRevealStatus.REVEALED
                : existingDm.phoneRevealStatus,
          },
        });
      } else {
        await prisma.decisionMaker.create({
          data: {
            companyLeadId: lead.id,
            fullName: `${lead.companyName} Talent Desk`,
            designation: "HR / Recruiting Contact",
            email: verifiedWebsiteEmail,
            emailStatus: verifiedWebsiteEmail ? "scraped_verified" : null,
            phoneOrWhatsapp: scrapedPhone,
            phoneSource: scrapedPhone ? "WEBSITE_CRAWL" : null,
            phoneRevealStatus: scrapedPhone
              ? PhoneRevealStatus.REVEALED
              : PhoneRevealStatus.NOT_REQUESTED,
            confidenceNote: "Step 2: Website /contact & /careers crawl + MX check",
          },
        });
      }
      decisionMakersUpdated += 1;
    }
  }

  // MX + SMTP pattern verification for named decision makers without email
  if (lead.domain && companyMxHosts.length > 0) {
    const dmList = await prisma.decisionMaker.findMany({
      where: { companyLeadId: lead.id },
      orderBy: { createdAt: "asc" },
    });

    for (const dm of dmList) {
      if (dm.email) continue;
      if (/talent desk|hiring contact/i.test(dm.fullName)) continue;

      const patterns = buildPatternEmails(dm.fullName, lead.domain);
      let matchedSmtp = false;
      for (const candidate of patterns) {
        const verified = await verifyEmailViaSmtp(
          companyMxHosts,
          candidate,
          lead.domain
        );
        if (verified) {
          await prisma.decisionMaker.update({
            where: { id: dm.id },
            data: {
              email: candidate,
              emailStatus: "smtp_verified",
              confidenceNote: "Step 2: MX + SMTP RCPT verified",
            },
          });
          decisionMakersUpdated += 1;
          smtpVerifiedCount += 1;
          matchedSmtp = true;
          break;
        }
      }

      if (!matchedSmtp && patterns[0]) {
        await prisma.decisionMaker.update({
          where: { id: dm.id },
          data: {
            email: patterns[0],
            emailStatus: "pattern_mx_valid",
            confidenceNote: "Step 2: Corporate pattern + valid MX domain",
          },
        });
        decisionMakersUpdated += 1;
      }
    }
  }

  if (siteTarget || lead.domain) {
    const mxStatus = companyMxHosts.length > 0 ? "valid" : "missing";
    const foundSummary = [
      websiteEmailFound ? `email=${websiteEmailFound}` : null,
      websitePhoneFound ? `phone=${websitePhoneFound}` : null,
      smtpVerifiedCount > 0 ? `smtpVerified=${smtpVerifiedCount}` : null,
    ]
      .filter(Boolean)
      .join(", ");

    await appendRunLog(searchRunId, {
      level: foundSummary ? "SUCCESS" : "INFO",
      source: "WEBSITE_MX",
      message: `${lead.companyName} (${lead.domain || siteTarget}): MX ${mxStatus}${
        foundSummary ? ` — found ${foundSummary} (₹0)` : " — no direct email/WhatsApp found on /contact or /careers"
      }`,
      meta: {
        company: lead.companyName,
        domain: lead.domain,
        siteTarget,
        mxStatus,
        mxHostsCount: companyMxHosts.length,
        websiteEmailFound,
        websitePhoneFound,
        smtpVerifiedCount,
      },
    });
  }

  return decisionMakersUpdated;
}

/**
 * Steps 1-3 Free & Gemini-Grounded Contact Waterfall (ZERO paid Apify search actor):
 * Step 1: Capture job-poster names, LinkedIn URLs, emails & phones from scraped JobSignals
 * Step 2: Crawl company website (/contact, /careers) + MX/SMTP pattern verification
 * Step 3: If still missing BOTH verified email AND phone/WhatsApp, run Gemini 3.5 Flash-Lite
 *         Google Search grounding to find official domain, public +91 numbers, and HR LinkedIn URLs,
 *         then immediately re-run Step 2 when a new domain or HR contact name is uncovered.
 */
export async function runTier1ContactDiscovery(
  companyLeadId: string,
  searchRunId?: string,
  options?: { skipExternalApifySearch?: boolean }
): Promise<{ decisionMakersUpdated: number; leadScore: number }> {
  const lead = await prisma.companyLead.findUnique({
    where: { id: companyLeadId },
    include: {
      jobSignals: { orderBy: { discoveredAt: "desc" } },
      decisionMakers: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!lead) {
    throw new Error(`CompanyLead not found: ${companyLeadId}`);
  }

  let decisionMakersUpdated = 0;

  // Step 1: Normal Job Scraper Direct Capture (₹0)
  for (const job of lead.jobSignals) {
    if (!job.jobPosterName?.trim()) continue;
    const posterName = job.jobPosterName.trim();
    const existing = await prisma.decisionMaker.findFirst({
      where: {
        companyLeadId: lead.id,
        fullName: { equals: posterName, mode: "insensitive" },
      },
    });
    if (!existing) {
      await prisma.decisionMaker.create({
        data: {
          companyLeadId: lead.id,
          fullName: posterName,
          designation: "Job Poster / Hiring Lead",
          linkedinProfileUrl: job.jobPosterProfileUrl?.trim() || null,
          confidenceNote: `Step 1: Captured from ${job.portalSource} job posting`,
        },
      });
      decisionMakersUpdated += 1;
    } else if (!existing.linkedinProfileUrl && job.jobPosterProfileUrl?.trim()) {
      await prisma.decisionMaker.update({
        where: { id: existing.id },
        data: { linkedinProfileUrl: job.jobPosterProfileUrl.trim() },
      });
      decisionMakersUpdated += 1;
    }
  }

  // Step 2: Company Website Crawl + Free MX/SMTP Pattern Verification (₹0)
  decisionMakersUpdated += await runWebsiteCrawlAndMxPatterns(lead.id, searchRunId);

  // Step 3: Gemini Web Search Grounding (gemini-3.5-flash-lite + googleSearch: {})
  // Run ONLY if Steps 1 & 2 did not yield BOTH verified email AND phoneOrWhatsapp.
  const dmsAfterStep2 = await prisma.decisionMaker.findMany({
    where: { companyLeadId: lead.id },
    orderBy: { createdAt: "asc" },
  });

  if (
    !options?.skipExternalApifySearch &&
    !hasBothVerifiedEmailAndPhone(dmsAfterStep2)
  ) {
    const geminiRes = await groundCompanyContactsWithGemini({
      companyName: lead.companyName,
      location: lead.jobSignals[0]?.location,
      domainHint: lead.domain,
      openRoles: lead.jobSignals.map((j) => j.jobTitle),
      searchRunId,
    });

    const costInr = formatInrFromUsd(geminiRes.estimatedUsd ?? 0);
    const groundingUrls = geminiRes.groundingUrls ?? [];
    const webSearchQueries = geminiRes.webSearchQueries ?? [];
    await appendRunLog(searchRunId, {
      level: geminiRes.skipped ? "WARN" : "INFO",
      source: "GEMINI_SEARCH",
      message: geminiRes.skipped
        ? `Gemini Web Search skipped for ${lead.companyName}: ${geminiRes.error || "unavailable"}`
        : `Gemini Web Search (${lead.companyName}): ${geminiRes.contacts.length} HR/Founder contact(s), domain=${
            geminiRes.domain || "none"
          }, phone=${geminiRes.companyPhone || "none"} • ${groundingUrls.length} source(s) • ${
            geminiRes.totalTokens ?? 0
          } tok (${costInr})`,
      meta: {
        company: lead.companyName,
        querySent: geminiRes.querySent,
        webSearchQueries,
        groundingUrls,
        domain: geminiRes.domain,
        website: geminiRes.website,
        companyPhone: geminiRes.companyPhone,
        contacts: geminiRes.contacts.map((c) => ({
          fullName: c.fullName,
          designation: c.designation,
          linkedinProfileUrl: c.linkedinProfileUrl,
          email: c.email,
          phoneOrWhatsapp: c.phoneOrWhatsapp,
        })),
        totalTokens: geminiRes.totalTokens ?? 0,
        costInr,
      },
    });

    let discoveredNewDomainOrName = false;
    if (!geminiRes.skipped) {
      if (
        (geminiRes.website && !lead.website) ||
        (geminiRes.domain && !lead.domain) ||
        (geminiRes.companyLinkedinUrl && !lead.linkedinUrl)
      ) {
        await prisma.companyLead.update({
          where: { id: lead.id },
          data: {
            website: lead.website || geminiRes.website,
            domain: lead.domain || geminiRes.domain,
            linkedinUrl: lead.linkedinUrl || geminiRes.companyLinkedinUrl,
          },
        });
        discoveredNewDomainOrName = Boolean(geminiRes.domain && !lead.domain);
      }

      if (geminiRes.companyPhone) {
        const firstDm = await prisma.decisionMaker.findFirst({
          where: { companyLeadId: lead.id },
          orderBy: { createdAt: "asc" },
        });
        if (firstDm && !firstDm.phoneOrWhatsapp) {
          await prisma.decisionMaker.update({
            where: { id: firstDm.id },
            data: {
              phoneOrWhatsapp: geminiRes.companyPhone,
              phoneSource: "GEMINI_WEB_SEARCH",
              phoneRevealStatus: PhoneRevealStatus.REVEALED,
            },
          });
          decisionMakersUpdated += 1;
        } else if (!firstDm && geminiRes.contacts.length === 0) {
          await prisma.decisionMaker.create({
            data: {
              companyLeadId: lead.id,
              fullName: `${lead.companyName} HR Desk`,
              designation: "HR / Recruiting Contact",
              phoneOrWhatsapp: geminiRes.companyPhone,
              phoneSource: "GEMINI_WEB_SEARCH",
              phoneRevealStatus: PhoneRevealStatus.REVEALED,
              confidenceNote: "Step 3: Gemini Web Search grounding",
            },
          });
          decisionMakersUpdated += 1;
        }
      }

      for (const person of geminiRes.contacts.slice(0, 2)) {
        if (!isAllowedSeniorDecisionMaker(person.designation)) continue;
        const verifiedLinkedinUrl = isValidDirectLinkedInProfileUrl(
          person.linkedinProfileUrl
        );
        let verifiedEmail: string | null = null;
        let verifiedEmailStatus: string | null = null;
        if (person.email) {
          const dom = person.email.split("@")[1];
          const mx = dom ? await resolveMxRecords(dom, searchRunId) : [];
          if (mx.length > 0) {
            verifiedEmail = person.email;
            verifiedEmailStatus = "scraped_verified";
          }
        }

        const existingDm = await prisma.decisionMaker.findFirst({
          where: {
            companyLeadId: lead.id,
            OR: [
              ...(verifiedLinkedinUrl
                ? [{ linkedinProfileUrl: verifiedLinkedinUrl }]
                : []),
              { fullName: { equals: person.fullName, mode: "insensitive" } },
            ],
          },
        });

        if (!existingDm) {
          await prisma.decisionMaker.create({
            data: {
              companyLeadId: lead.id,
              fullName: person.fullName,
              designation: person.designation,
              linkedinProfileUrl: verifiedLinkedinUrl,
              email: verifiedEmail,
              emailStatus: verifiedEmailStatus,
              phoneOrWhatsapp: person.phoneOrWhatsapp,
              phoneSource: person.phoneOrWhatsapp ? "GEMINI_WEB_SEARCH" : null,
              phoneRevealStatus: person.phoneOrWhatsapp
                ? PhoneRevealStatus.REVEALED
                : PhoneRevealStatus.NOT_REQUESTED,
              confidenceNote: person.sourceNote,
            },
          });
          decisionMakersUpdated += 1;
          discoveredNewDomainOrName = true;
        } else {
          await prisma.decisionMaker.update({
            where: { id: existingDm.id },
            data: {
              linkedinProfileUrl:
                existingDm.linkedinProfileUrl || verifiedLinkedinUrl,
              email: existingDm.email || verifiedEmail,
              emailStatus: existingDm.emailStatus || verifiedEmailStatus,
              phoneOrWhatsapp:
                existingDm.phoneOrWhatsapp || person.phoneOrWhatsapp,
              phoneSource:
                existingDm.phoneSource ||
                (person.phoneOrWhatsapp ? "GEMINI_WEB_SEARCH" : null),
              phoneRevealStatus:
                existingDm.phoneOrWhatsapp || person.phoneOrWhatsapp
                  ? PhoneRevealStatus.REVEALED
                  : existingDm.phoneRevealStatus,
            },
          });
          decisionMakersUpdated += 1;
        }
      }

      if (discoveredNewDomainOrName) {
        decisionMakersUpdated += await runWebsiteCrawlAndMxPatterns(
          lead.id,
          searchRunId
        );
      }
    }
  } else if (!options?.skipExternalApifySearch) {
    await appendRunLog(searchRunId, {
      level: "INFO",
      source: "GEMINI_SEARCH",
      message: `Skipped Gemini Web Search for ${lead.companyName} — Steps 1-2 already found verified email & phone (₹0).`,
      meta: { company: lead.companyName },
    });
  }

  const leadScore = await recalculateCompanyLeadScore(lead.id);
  return { decisionMakersUpdated, leadScore };
}

function normalizeCompanyLinkedinUrl(rawUrl?: string | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const cleaned = rawUrl.trim().split("?")[0].split("#")[0].replace(/\/+$/, "");
  const normalized = cleaned.replace(/^http:\/\//i, "https://");
  const match = normalized.match(
    /^https:\/\/(?:(?:www|in)\.)?linkedin\.com\/company\/([a-zA-Z0-9_%-]+)$/i
  );
  if (!match) return null;
  return `https://www.linkedin.com/company/${match[1]}`;
}

function extractRootDomain(urlOrDomain?: string | null): string | null {
  if (!urlOrDomain || typeof urlOrDomain !== "string") return null;
  try {
    const parsed = new URL(
      urlOrDomain.startsWith("http") ? urlOrDomain.trim() : `https://${urlOrDomain.trim()}`
    );
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const parts = host.split(".").filter(Boolean);
    if (parts.length >= 2) {
      return parts.slice(-2).join(".");
    }
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Gated Google Maps (`compass/crawler-google-places`) phone enrichment fallback:
 * Runs ONLY for qualified leads still lacking a valid Indian phone number after
 * Portal Extraction + Website/MX Crawl + Gemini Search, capped at `maxLookups`.
 * Paid add-ons (reviews, images, competitors, contact scraping) are disabled.
 */
export async function runGoogleMapsPhoneFallbackBatch(params: {
  companyLeadIds: string[];
  searchRunId?: string;
  maxLookups: number;
  signal?: AbortSignal;
}): Promise<{
  checkedCount: number;
  phonesUpdated: number;
  skippedReason?: string;
}> {
  if (params.companyLeadIds.length === 0 || params.maxLookups <= 0) {
    return { checkedCount: 0, phonesUpdated: 0 };
  }

  const { apifyApiToken: apifyToken } = await getProviderApiKeys();
  if (!apifyToken) {
    await appendRunLog(params.searchRunId, {
      level: "WARN",
      source: "APIFY",
      message: `[MAPS-FALLBACK] Skipped ${APIFY_GOOGLE_MAPS_ACTOR} — APIFY_API_TOKEN not configured.`,
    });
    return {
      checkedCount: 0,
      phonesUpdated: 0,
      skippedReason: "APIFY_API_TOKEN not configured",
    };
  }

  const leads = await prisma.companyLead.findMany({
    where: {
      id: { in: params.companyLeadIds },
      deletedAt: null,
    },
    include: {
      jobSignals: { orderBy: { discoveredAt: "desc" } },
      decisionMakers: { orderBy: { createdAt: "asc" } },
    },
  });

  const candidates = leads
    .filter((lead) => {
      const hasValidPhone = lead.decisionMakers.some((d) =>
        Boolean(normalizeIndianPhone(d.phoneOrWhatsapp))
      );
      return !hasValidPhone;
    })
    .slice(0, params.maxLookups)
    .map((lead) => {
      const rawLoc = lead.jobSignals[0]?.location?.trim() || "India";
      const city = rawLoc.split(",")[0]?.trim() || "India";
      return {
        lead,
        city,
        searchString: `${lead.companyName} ${city}`.trim(),
        leadRootDomain: extractRootDomain(lead.domain || lead.website),
        normalizedCompany: normalizeCompanyName(lead.companyName),
      };
    });

  if (candidates.length === 0) {
    await appendRunLog(params.searchRunId, {
      level: "SUCCESS",
      source: "APIFY",
      message: `[MAPS-FALLBACK] Skipped ${APIFY_GOOGLE_MAPS_ACTOR} — all ${leads.length} qualified lead(s) already have a valid Indian phone number.`,
    });
    return { checkedCount: 0, phonesUpdated: 0 };
  }

  const client = new ApifyClient({ token: apifyToken });
  const startedAt = Date.now();
  let phonesUpdated = 0;

  try {
    if (params.signal?.aborted) {
      return { checkedCount: 0, phonesUpdated: 0 };
    }

    await appendRunLog(params.searchRunId, {
      level: "INFO",
      source: "APIFY",
      message: `[MAPS-FALLBACK] Querying ${APIFY_GOOGLE_MAPS_ACTOR} for ${candidates.length} lead(s) missing valid Indian phone numbers (cap=${params.maxLookups}).`,
      meta: {
        actor: APIFY_GOOGLE_MAPS_ACTOR,
        queries: candidates.map((c) => c.searchString),
      },
    });

    const run = await client.actor(APIFY_GOOGLE_MAPS_ACTOR).call(
      {
        searchStringsArray: candidates.map((c) => c.searchString),
        maxCrawledPlacesPerSearch: 1,
        language: "en",
        skipClosedPlaces: true,
        maxReviews: 0,
        maxImages: 0,
        maxCompetitorsToAnalyze: 0,
      },
      { maxTotalChargeUsd: 0.25, timeout: 120, waitSecs: 130, log: null }
    );

    const costUsd =
      typeof (run as { usageTotalUsd?: unknown })?.usageTotalUsd === "number"
        ? (run as { usageTotalUsd: number }).usageTotalUsd
        : 0;

    let itemCount = 0;
    if (run?.defaultDatasetId) {
      const { items } = await client
        .dataset(run.defaultDatasetId)
        .listItems({ limit: candidates.length * 2 });
      itemCount = items.length;

      for (const rawItem of items) {
        const place = rawItem as Record<string, unknown>;
        const rawPhone =
          typeof place.phoneUnformatted === "string"
            ? place.phoneUnformatted
            : typeof place.phone === "string"
            ? place.phone
            : "";
        const validPhone = normalizeIndianPhone(rawPhone);
        if (!validPhone) continue;

        const placeTitle =
          typeof place.title === "string" ? place.title.trim() : "";
        const placeWebsite =
          typeof place.website === "string" ? place.website.trim() : "";
        const placeSearchStr =
          typeof place.searchString === "string"
            ? place.searchString.trim().toLowerCase()
            : "";
        const placeAddress =
          typeof place.address === "string" ? place.address.toLowerCase() : "";
        const placeCity =
          typeof place.city === "string" ? place.city.toLowerCase() : "";
        const placeRootDomain = extractRootDomain(placeWebsite);

        // Match place back to candidate
        const matchedCandidate = candidates.find((c) => {
          if (placeSearchStr && placeSearchStr === c.searchString.toLowerCase()) {
            return true;
          }
          if (c.leadRootDomain && placeRootDomain) {
            return c.leadRootDomain === placeRootDomain;
          }
          const normTitle = normalizeCompanyName(placeTitle);
          return (
            Boolean(normTitle) &&
            (normTitle === c.normalizedCompany ||
              normTitle.includes(c.normalizedCompany) ||
              c.normalizedCompany.includes(normTitle))
          );
        });

        if (!matchedCandidate) continue;

        // Domain-match OR title + city match verification
        const domainMatches = Boolean(
          matchedCandidate.leadRootDomain &&
            placeRootDomain &&
            matchedCandidate.leadRootDomain === placeRootDomain
        );
        const normPlaceTitle = normalizeCompanyName(placeTitle);
        const titleMatches = Boolean(
          normPlaceTitle &&
            (normPlaceTitle === matchedCandidate.normalizedCompany ||
              normPlaceTitle.includes(matchedCandidate.normalizedCompany) ||
              matchedCandidate.normalizedCompany.includes(normPlaceTitle))
        );
        const cityLower = matchedCandidate.city.toLowerCase();
        const cityMatches =
          cityLower === "india" ||
          placeAddress.includes(cityLower) ||
          placeCity.includes(cityLower);

        if (!domainMatches && !(titleMatches && cityMatches && !matchedCandidate.leadRootDomain)) {
          continue;
        }

        const existingDm = matchedCandidate.lead.decisionMakers[0];
        if (existingDm) {
          if (!existingDm.phoneOrWhatsapp) {
            await prisma.decisionMaker.update({
              where: { id: existingDm.id },
              data: {
                phoneOrWhatsapp: validPhone.formatted,
                phoneSource: "GOOGLE_MAPS",
                phoneRevealStatus: PhoneRevealStatus.REVEALED,
              },
            });
            phonesUpdated += 1;
          }
        } else {
          await prisma.decisionMaker.create({
            data: {
              companyLeadId: matchedCandidate.lead.id,
              fullName: `${matchedCandidate.lead.companyName} Office`,
              designation: "Head of HR",
              phoneOrWhatsapp: validPhone.formatted,
              phoneSource: "GOOGLE_MAPS",
              phoneRevealStatus: PhoneRevealStatus.REVEALED,
              confidenceNote: `Google Maps (${placeTitle || matchedCandidate.city})`,
            },
          });
          phonesUpdated += 1;
        }

        if (placeWebsite && !matchedCandidate.lead.website) {
          await prisma.companyLead.update({
            where: { id: matchedCandidate.lead.id },
            data: {
              website: placeWebsite,
              domain: matchedCandidate.lead.domain || placeRootDomain,
            },
          });
        }

        await recalculateCompanyLeadScore(matchedCandidate.lead.id);
      }
    }

    await recordApiUsage({
      provider: "apify",
      operation: "maps:phone_fallback",
      modelOrActor: APIFY_GOOGLE_MAPS_ACTOR,
      status: "SUCCESS",
      costUsd,
      unitsCount: itemCount,
      durationMs: Date.now() - startedAt,
      searchRunId: params.searchRunId,
    });

    await appendRunLog(params.searchRunId, {
      level: phonesUpdated > 0 ? "SUCCESS" : "INFO",
      source: "APIFY",
      message: `[MAPS-FALLBACK] ${APIFY_GOOGLE_MAPS_ACTOR} checked ${candidates.length} lead(s) -> updated ${phonesUpdated} valid Indian phone number(s) (${formatInrFromUsd(costUsd)}).`,
      meta: {
        actor: APIFY_GOOGLE_MAPS_ACTOR,
        apifyRunId: run?.id,
        checkedCount: candidates.length,
        itemCount,
        phonesUpdated,
        costInr: formatInrFromUsd(costUsd),
      },
    });

    return { checkedCount: candidates.length, phonesUpdated };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordApiUsage({
      provider: "apify",
      operation: "maps:phone_fallback",
      modelOrActor: APIFY_GOOGLE_MAPS_ACTOR,
      status: "ERROR",
      durationMs: Date.now() - startedAt,
      errorMessage: msg,
      searchRunId: params.searchRunId,
    });
    await appendRunLog(params.searchRunId, {
      level: "WARN",
      source: "APIFY",
      message: `[MAPS-FALLBACK] ${APIFY_GOOGLE_MAPS_ACTOR} failed: ${msg}`,
      meta: { actor: APIFY_GOOGLE_MAPS_ACTOR, error: msg },
    });
    return { checkedCount: candidates.length, phonesUpdated: 0 };
  }
}

/**
 * Stage 3 — Targeted Decision-Maker Lookup (`harvestapi/linkedin-company-employees`, No Cookies):
 * - Runs ONLY if lead has no verified senior decision-maker (CEO, Founder, Owner, Head of Recruitment/HR)
 *   AND has a valid LinkedIn company URL (`https://www.linkedin.com/company/<slug>`).
 * - Never fails the parent job on empty results or actor errors; sets FAILED_OR_EMPTY cleanly.
 */
export async function runTier2ApifyProfileEnrichment(
  companyLeadId: string,
  searchRunId?: string,
  options?: { skipPaidApifyCall?: boolean; capLimit?: number }
): Promise<ContactEnrichmentTierResult> {
  const lead = await prisma.companyLead.findUnique({
    where: { id: companyLeadId },
    include: {
      jobSignals: { orderBy: { discoveredAt: "desc" } },
      decisionMakers: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!lead) {
    throw new Error(`CompanyLead not found: ${companyLeadId}`);
  }

  const hasVerifiedSeniorDm = lead.decisionMakers.some(
    (d) =>
      isAllowedSeniorDecisionMaker(d.designation) &&
      (Boolean(isValidDirectLinkedInProfileUrl(d.linkedinProfileUrl)) ||
        Boolean(d.email?.trim()))
  );

  // Skip HarvestAPI if senior decision-maker is already verified or direct contact exists
  if (hasVerifiedSeniorDm || hasVerifiedDirectContact(lead.decisionMakers)) {
    await appendRunLog(searchRunId, {
      level: "SUCCESS",
      source: "APIFY",
      message: `[HARVEST-DM] Skipped ${APIFY_HARVEST_EMPLOYEES_ACTOR} for ${lead.companyName} — senior decision-maker / direct contact already verified.`,
      meta: { company: lead.companyName, actor: APIFY_HARVEST_EMPLOYEES_ACTOR },
    });
    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        apifyDeepScanStatus: ApifyDeepScanStatus.SUCCEEDED,
        apifyDeepScanError: null,
        lastEnrichedAt: new Date(),
      },
    });
    const leadScore = await recalculateCompanyLeadScore(lead.id);
    return {
      companyName: lead.companyName,
      status: ApifyDeepScanStatus.SUCCEEDED,
      skippedTier2: true,
      hasDirectContact: hasVerifiedDirectContact(lead.decisionMakers),
      decisionMakersUpdated: 0,
      leadScore,
    };
  }

  const companyLinkedinUrl = normalizeCompanyLinkedinUrl(lead.linkedinUrl);

  const { apifyApiToken: apifyToken } = await getProviderApiKeys();
  if (!apifyToken) {
    const reason = "APIFY_API_TOKEN is not configured.";
    await appendRunLog(searchRunId, {
      level: "WARN",
      source: "APIFY",
      message: `[HARVEST-DM] Skipped ${APIFY_HARVEST_EMPLOYEES_ACTOR} for ${lead.companyName} — APIFY_API_TOKEN is not configured.`,
      meta: { company: lead.companyName, actor: APIFY_HARVEST_EMPLOYEES_ACTOR },
    });
    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        apifyDeepScanStatus: ApifyDeepScanStatus.FAILED_OR_EMPTY,
        apifyDeepScanError: reason,
        lastEnrichedAt: new Date(),
      },
    });
    const leadScore = await recalculateCompanyLeadScore(lead.id);
    return {
      companyName: lead.companyName,
      status: ApifyDeepScanStatus.FAILED_OR_EMPTY,
      skippedTier2: true,
      hasDirectContact: false,
      decisionMakersUpdated: 0,
      leadScore,
      error: reason,
    };
  }

  if (!companyLinkedinUrl) {
    const reason =
      "No LinkedIn company URL (linkedin.com/company/...) available for senior decision-maker lookup.";
    await appendRunLog(searchRunId, {
      level: "WARN",
      source: "APIFY",
      message: `[HARVEST-DM] Skipped ${APIFY_HARVEST_EMPLOYEES_ACTOR} for ${lead.companyName} — no LinkedIn company URL available.`,
      meta: { company: lead.companyName, actor: APIFY_HARVEST_EMPLOYEES_ACTOR },
    });
    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        apifyDeepScanStatus: ApifyDeepScanStatus.FAILED_OR_EMPTY,
        apifyDeepScanError: reason,
        lastEnrichedAt: new Date(),
      },
    });
    const leadScore = await recalculateCompanyLeadScore(lead.id);
    return {
      companyName: lead.companyName,
      status: ApifyDeepScanStatus.FAILED_OR_EMPTY,
      skippedTier2: true,
      didTriggerApify: false,
      hasDirectContact: false,
      decisionMakersUpdated: 0,
      leadScore,
      error: reason,
    };
  }

  if (options?.skipPaidApifyCall) {
    const reason = `Skipped ${APIFY_HARVEST_EMPLOYEES_ACTOR} — reached per-run cap (${
      options.capLimit ?? 10
    }).`;
    await appendRunLog(searchRunId, {
      level: "WARN",
      source: "APIFY",
      message: `[HARVEST-DM] ${lead.companyName}: ${reason}`,
      meta: {
        company: lead.companyName,
        actor: APIFY_HARVEST_EMPLOYEES_ACTOR,
        capLimit: options.capLimit,
      },
    });
    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        apifyDeepScanStatus: ApifyDeepScanStatus.FAILED_OR_EMPTY,
        apifyDeepScanError: reason,
        lastEnrichedAt: new Date(),
      },
    });
    const leadScore = await recalculateCompanyLeadScore(lead.id);
    return {
      companyName: lead.companyName,
      status: ApifyDeepScanStatus.FAILED_OR_EMPTY,
      skippedTier2: true,
      didTriggerApify: false,
      hasDirectContact: false,
      decisionMakersUpdated: 0,
      leadScore,
      error: reason,
    };
  }

  const hasAnyEmail = lead.decisionMakers.some((d) => Boolean(d.email?.trim()));
  const profileScraperMode = hasAnyEmail
    ? "Short ($4 per 1k)"
    : "Full + email search ($12 per 1k)";

  const client = new ApifyClient({ token: apifyToken });
  const startedAt = Date.now();
  let decisionMakersUpdated = 0;

  try {
    await appendRunLog(searchRunId, {
      level: "INFO",
      source: "APIFY",
      message: `[HARVEST-DM] Triggered ${APIFY_HARVEST_EMPLOYEES_ACTOR} for ${lead.companyName} (${companyLinkedinUrl}, mode=${profileScraperMode}).`,
      meta: {
        company: lead.companyName,
        actor: APIFY_HARVEST_EMPLOYEES_ACTOR,
        companyLinkedinUrl,
        profileScraperMode,
      },
    });

    const run = await client.actor(APIFY_HARVEST_EMPLOYEES_ACTOR).call(
      {
        companies: [companyLinkedinUrl],
        profileScraperMode,
        seniorityLevelIds: ["310", "320", "300", "220"],
        jobTitles: [
          "CEO",
          "Chief Executive Officer",
          "Founder",
          "Co-Founder",
          "Owner",
          "Managing Director",
          "Head of Recruitment",
          "Head of HR",
          "HR Head",
          "Head of Talent Acquisition",
        ],
        maxItems: 3,
      },
      { maxTotalChargeUsd: 0.05, timeout: 90, waitSecs: 100, log: null }
    );

    const costUsd =
      typeof (run as { usageTotalUsd?: unknown })?.usageTotalUsd === "number"
        ? (run as { usageTotalUsd: number }).usageTotalUsd
        : 0;

    let itemCount = 0;
    if (run?.defaultDatasetId) {
      const { items } = await client
        .dataset(run.defaultDatasetId)
        .listItems({ limit: 5 });
      itemCount = items.length;

      for (const rawItem of items) {
        const extracted = extractProfileContactFields(
          rawItem as Record<string, unknown>
        );
        if (
          !extracted.designation ||
          !isAllowedSeniorDecisionMaker(extracted.designation)
        ) {
          continue;
        }
        if (!extracted.linkedinUrl && !extracted.email && !extracted.phoneOrWhatsapp) {
          continue;
        }

        let validEmail: string | null = null;
        if (extracted.email) {
          const emailDomain = extracted.email.split("@")[1];
          if (emailDomain) {
            const mx = await resolveMxRecords(emailDomain, searchRunId);
            if (mx.length > 0) {
              validEmail = extracted.email;
            }
          }
        }

        if (!extracted.linkedinUrl && !validEmail && !extracted.phoneOrWhatsapp) {
          continue;
        }

        const existingDm = extracted.linkedinUrl
          ? await prisma.decisionMaker.findFirst({
              where: {
                companyLeadId: lead.id,
                linkedinProfileUrl: {
                  contains: extracted.linkedinUrl,
                  mode: "insensitive",
                },
              },
            })
          : extracted.fullName
          ? await prisma.decisionMaker.findFirst({
              where: {
                companyLeadId: lead.id,
                fullName: { equals: extracted.fullName, mode: "insensitive" },
              },
            })
          : null;

        if (existingDm) {
          await prisma.decisionMaker.update({
            where: { id: existingDm.id },
            data: {
              fullName: extracted.fullName || existingDm.fullName,
              designation: extracted.designation || existingDm.designation,
              email: validEmail || existingDm.email,
              emailStatus: validEmail ? "apify_verified" : existingDm.emailStatus,
              phoneOrWhatsapp:
                extracted.phoneOrWhatsapp || existingDm.phoneOrWhatsapp,
              phoneSource: extracted.phoneOrWhatsapp
                ? "HARVEST_LINKEDIN_DM"
                : existingDm.phoneSource,
              phoneRevealStatus: extracted.phoneOrWhatsapp
                ? PhoneRevealStatus.REVEALED
                : existingDm.phoneRevealStatus,
              linkedinProfileUrl:
                extracted.linkedinUrl || existingDm.linkedinProfileUrl,
              confidenceNote: "HarvestAPI LinkedIn Decision-Maker (Tier 2)",
            },
          });
        } else {
          await prisma.decisionMaker.create({
            data: {
              companyLeadId: lead.id,
              fullName: extracted.fullName || "Senior Decision Maker",
              designation: extracted.designation,
              email: validEmail,
              emailStatus: validEmail ? "apify_verified" : null,
              phoneOrWhatsapp: extracted.phoneOrWhatsapp,
              phoneSource: extracted.phoneOrWhatsapp
                ? "HARVEST_LINKEDIN_DM"
                : null,
              phoneRevealStatus: extracted.phoneOrWhatsapp
                ? PhoneRevealStatus.REVEALED
                : PhoneRevealStatus.NOT_REQUESTED,
              linkedinProfileUrl: extracted.linkedinUrl,
              confidenceNote: "HarvestAPI LinkedIn Decision-Maker (Tier 2)",
            },
          });
        }
        decisionMakersUpdated += 1;
      }
    }

    await recordApiUsage({
      provider: "apify",
      operation: "tier2:harvest_dm",
      modelOrActor: APIFY_HARVEST_EMPLOYEES_ACTOR,
      status: "SUCCESS",
      costUsd,
      unitsCount: itemCount,
      durationMs: Date.now() - startedAt,
      searchRunId,
    });

    const refreshedDms = await prisma.decisionMaker.findMany({
      where: { companyLeadId: lead.id },
    });
    const foundDirect = hasVerifiedDirectContact(refreshedDms);

    const status =
      foundDirect || decisionMakersUpdated > 0
        ? ApifyDeepScanStatus.SUCCEEDED
        : ApifyDeepScanStatus.FAILED_OR_EMPTY;
    const errorMsg =
      foundDirect || decisionMakersUpdated > 0
        ? null
        : "HarvestAPI LinkedIn Decision-Maker returned no verified senior profiles.";

    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        apifyDeepScanStatus: status,
        apifyDeepScanError: errorMsg,
        lastEnrichedAt: new Date(),
      },
    });

    const leadScore = await recalculateCompanyLeadScore(lead.id);
    await appendRunLog(searchRunId, {
      level: foundDirect || decisionMakersUpdated > 0 ? "SUCCESS" : "WARN",
      source: "APIFY",
      message: `[HARVEST-DM] ${APIFY_HARVEST_EMPLOYEES_ACTOR} finished for ${lead.companyName}: ${decisionMakersUpdated} senior profile(s) saved (runId=${run?.id || "n/a"}, ${itemCount} item(s), ${formatInrFromUsd(costUsd)}).`,
      meta: {
        company: lead.companyName,
        actor: APIFY_HARVEST_EMPLOYEES_ACTOR,
        apifyRunId: run?.id,
        itemCount,
        decisionMakersUpdated,
        foundDirect,
        costInr: formatInrFromUsd(costUsd),
        durationMs: Date.now() - startedAt,
      },
    });
    return {
      companyName: lead.companyName,
      status,
      skippedTier2: false,
      didTriggerApify: true,
      hasDirectContact: foundDirect,
      decisionMakersUpdated,
      leadScore,
      error: errorMsg,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordApiUsage({
      provider: "apify",
      operation: "tier2:harvest_dm",
      modelOrActor: APIFY_HARVEST_EMPLOYEES_ACTOR,
      status: "ERROR",
      durationMs: Date.now() - startedAt,
      errorMessage: msg,
      searchRunId,
    });
    await recordAppLog({
      level: "WARN",
      source: "apify",
      message: `[HARVEST-DM] ${APIFY_HARVEST_EMPLOYEES_ACTOR} failed for ${lead.companyName}: ${msg}`,
      metadata: {
        companyLeadId: lead.id,
        actorId: APIFY_HARVEST_EMPLOYEES_ACTOR,
        searchRunId,
      },
    });
    await appendRunLog(searchRunId, {
      level: "ERROR",
      source: "APIFY",
      message: `[HARVEST-DM] ${APIFY_HARVEST_EMPLOYEES_ACTOR} failed for ${lead.companyName}: ${msg}`,
      meta: {
        company: lead.companyName,
        actor: APIFY_HARVEST_EMPLOYEES_ACTOR,
        error: msg,
        durationMs: Date.now() - startedAt,
      },
    });

    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        apifyDeepScanStatus: ApifyDeepScanStatus.FAILED_OR_EMPTY,
        apifyDeepScanError: msg,
        lastEnrichedAt: new Date(),
      },
    });
    const leadScore = await recalculateCompanyLeadScore(lead.id);

    return {
      companyName: lead.companyName,
      status: ApifyDeepScanStatus.FAILED_OR_EMPTY,
      skippedTier2: false,
      didTriggerApify: true,
      hasDirectContact: false,
      decisionMakersUpdated: 0,
      leadScore,
      error: msg,
    };
  }
}

export async function enrichLeadWithApifyTiers(
  companyLeadId: string,
  searchRunId?: string
): Promise<ContactEnrichmentTierResult> {
  await runTier1ContactDiscovery(companyLeadId, searchRunId);
  return runTier2ApifyProfileEnrichment(companyLeadId, searchRunId);
}
