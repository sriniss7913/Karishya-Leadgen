import { NextRequest, NextResponse } from "next/server";
import { PhoneRevealStatus } from "@prisma/client";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getProviderApiKeys } from "@/lib/settings";
import { recordActivityLog, recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { enrichWithContactOut } from "@/services/contactOutService";
import {
  enrichWithGetProspect,
  extractCleanCompanyDomain,
  isNamedPerson,
} from "@/services/getProspectService";
import { enrichWithHunter } from "@/services/hunterService";
import { enrichWithSerper } from "@/services/serperService";
import { requestSignalHireLookup } from "@/services/signalHireService";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  let body: { provider?: unknown; decisionMakerId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const rawProvider =
    typeof body.provider === "string"
      ? body.provider.trim().toUpperCase()
      : "";
  const provider =
    rawProvider === "CONTACTOUT" ||
    rawProvider === "SIGNALHIRE" ||
    rawProvider === "HUNTER" ||
    rawProvider === "SERPER" ||
    rawProvider === "GETPROSPECT"
      ? (rawProvider as
          | "CONTACTOUT"
          | "SIGNALHIRE"
          | "HUNTER"
          | "SERPER"
          | "GETPROSPECT")
      : null;

  if (!provider) {
    return NextResponse.json(
      {
        error:
          'provider must be "CONTACTOUT", "SIGNALHIRE", "HUNTER", "SERPER", or "GETPROSPECT".',
      },
      { status: 400 }
    );
  }

  const keys = await getProviderApiKeys();
  if (provider === "CONTACTOUT" && !keys.contactOutApiKey) {
    return NextResponse.json(
      { error: "ContactOut API key is not configured in Admin Panel." },
      { status: 400 }
    );
  }
  if (provider === "SIGNALHIRE" && !keys.signalHireApiKey) {
    return NextResponse.json(
      { error: "SignalHire API key is not configured in Admin Panel." },
      { status: 400 }
    );
  }
  if (provider === "HUNTER" && !keys.hunterApiKey) {
    return NextResponse.json(
      { error: "Hunter.io API key is not configured in Admin Panel." },
      { status: 400 }
    );
  }
  if (provider === "SERPER" && !keys.serperApiKey) {
    return NextResponse.json(
      { error: "Serper.dev API key is not configured in Admin Panel." },
      { status: 400 }
    );
  }
  if (provider === "GETPROSPECT" && !keys.getProspectApiKey) {
    return NextResponse.json(
      { error: "GetProspect API key is not configured in Admin Panel." },
      { status: 400 }
    );
  }

  const lead = await prisma.companyLead.findUnique({
    where: { id },
    include: {
      decisionMakers: { orderBy: { createdAt: "asc" } },
      jobSignals: { orderBy: { discoveredAt: "desc" } },
    },
  });

  if (!lead || lead.deletedAt) {
    return NextResponse.json({ error: "Lead not found." }, { status: 404 });
  }

  const dmId =
    typeof body.decisionMakerId === "string"
      ? body.decisionMakerId.trim()
      : "";
  const targetDm =
    (dmId ? lead.decisionMakers.find((d) => d.id === dmId) : null) ??
    lead.decisionMakers.find(
      (d) => Boolean(d.linkedinProfileUrl?.trim()) && isNamedPerson(d.fullName)
    ) ??
    lead.decisionMakers.find((d) => isNamedPerson(d.fullName)) ??
    lead.decisionMakers[0] ??
    null;

  const startedAt = Date.now();

  if (provider === "CONTACTOUT") {
    try {
      const result = await enrichWithContactOut({
        apiKey: keys.contactOutApiKey,
        linkedinUrl: targetDm?.linkedinProfileUrl || null,
        fullName: targetDm?.fullName || null,
        companyName: lead.companyName,
        domain: lead.domain,
      });

      await prisma.$transaction(async (tx) => {
        if (targetDm && (result.email || result.phone)) {
          await tx.decisionMaker.update({
            where: { id: targetDm.id },
            data: {
              ...(result.email ? { secondaryEmail: result.email } : {}),
              ...(result.phone ? { secondaryPhone: result.phone } : {}),
              verificationSource: "CONTACTOUT",
            },
          });
        }

        await tx.companyLead.update({
          where: { id: lead.id },
          data: {
            ...(result.email
              ? {
                  secondaryEmail: result.email,
                  secondaryEmailSource: "CONTACTOUT",
                }
              : {}),
            ...(result.phone
              ? {
                  secondaryPhone: result.phone,
                  secondaryPhoneSource: "CONTACTOUT",
                }
              : {}),
            updatedByUserId: auth.user.id,
          },
        });
      });

      const updatedLead = await prisma.companyLead.findUnique({
        where: { id: lead.id },
        include: {
          jobSignals: { orderBy: { discoveredAt: "desc" } },
          decisionMakers: { orderBy: { createdAt: "asc" } },
          outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
          createdByUser: { select: { id: true, fullName: true, email: true } },
          updatedByUser: { select: { id: true, fullName: true, email: true } },
        },
      });

      await Promise.all([
        recordApiUsage({
          provider: "contactout",
          operation: "people_enrich",
          modelOrActor: "contactout_v1",
          status: "SUCCESS",
          httpStatus: result.rawStatus,
          unitsCount: 1,
          durationMs: Date.now() - startedAt,
          userId: auth.user.id,
        }),
        recordActivityLog({
          userId: auth.user.id,
          companyLeadId: lead.id,
          action: "CONTACTOUT_ENRICH",
          details: `${auth.user.email} queried ContactOut for ${lead.companyName}: email=${
            result.email || "none"
          }, phone=${result.phone || "none"}`,
          metadata: {
            provider: "CONTACTOUT",
            secondaryEmail: result.email,
            secondaryPhone: result.phone,
          },
        }),
      ]);

      return NextResponse.json({
        status: "completed",
        secondaryEmail: result.email,
        secondaryPhone: result.phone,
        source: "CONTACTOUT",
        lead: updatedLead,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await recordApiUsage({
        provider: "contactout",
        operation: "people_enrich",
        modelOrActor: "contactout_v1",
        status: "ERROR",
        durationMs: Date.now() - startedAt,
        errorMessage: msg,
        userId: auth.user.id,
      });
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  if (provider === "SERPER") {
    const city =
      lead.jobSignals[0]?.location?.split(",")[0]?.trim() || "India";
    try {
      const result = await enrichWithSerper({
        apiKey: keys.serperApiKey,
        companyName: lead.companyName,
        city,
        domain: lead.domain,
        website: lead.website,
      });

      if (!result) {
        await Promise.all([
          recordApiUsage({
            provider: "serper",
            operation: "places_and_search",
            modelOrActor: "serper_v1",
            status: "SUCCESS",
            unitsCount: 1,
            durationMs: Date.now() - startedAt,
            userId: auth.user.id,
          }),
          recordAppLog({
            level: "INFO",
            source: "serper",
            message: `Serper.dev found no Indian phone or email for ${lead.companyName} (${city}).`,
            metadata: { companyLeadId: lead.id, city },
          }),
        ]);
        return NextResponse.json({
          status: "not_found",
          message: `Serper found no Indian phone or email for ${lead.companyName}.`,
        });
      }

      await prisma.companyLead.update({
        where: { id: lead.id },
        data: {
          ...(result.phone ? { serperPhone: result.phone } : {}),
          ...(result.email ? { serperEmail: result.email } : {}),
          ...(result.website && !lead.website
            ? { website: result.website }
            : {}),
          ...(result.email && !lead.secondaryEmail
            ? {
                secondaryEmail: result.email,
                secondaryEmailSource: "SERPER",
              }
            : {}),
          ...(result.phone && !lead.secondaryPhone
            ? {
                secondaryPhone: result.phone,
                secondaryPhoneSource: "SERPER",
              }
            : {}),
          updatedByUserId: auth.user.id,
        },
      });

      const updatedLead = await prisma.companyLead.findUnique({
        where: { id: lead.id },
        include: {
          jobSignals: { orderBy: { discoveredAt: "desc" } },
          decisionMakers: { orderBy: { createdAt: "asc" } },
          outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
          createdByUser: { select: { id: true, fullName: true, email: true } },
          updatedByUser: { select: { id: true, fullName: true, email: true } },
        },
      });

      await Promise.all([
        recordApiUsage({
          provider: "serper",
          operation: result.source,
          modelOrActor: "serper_v1",
          status: "SUCCESS",
          unitsCount: 1,
          durationMs: Date.now() - startedAt,
          userId: auth.user.id,
        }),
        recordActivityLog({
          userId: auth.user.id,
          companyLeadId: lead.id,
          action: "SERPER_ENRICH",
          details: `${auth.user.email} enriched ${lead.companyName} via Serper.dev (${result.source}): phone=${
            result.phone || "none"
          }, email=${result.email || "none"}`,
          metadata: {
            provider: "SERPER",
            source: result.source,
            phone: result.phone,
            email: result.email,
          },
        }),
        recordAppLog({
          level: "INFO",
          source: "serper",
          message: `Serper.dev enriched ${lead.companyName} (${result.source}): phone=${
            result.phone || "none"
          }, email=${result.email || "none"}`,
          metadata: {
            companyLeadId: lead.id,
            phone: result.phone,
            email: result.email,
          },
        }),
      ]);

      return NextResponse.json({
        status: "completed",
        serperPhone: result.phone,
        serperEmail: result.email,
        source: "SERPER",
        lead: updatedLead,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await Promise.all([
        recordApiUsage({
          provider: "serper",
          operation: "places_and_search",
          modelOrActor: "serper_v1",
          status: "ERROR",
          durationMs: Date.now() - startedAt,
          errorMessage: msg,
          userId: auth.user.id,
        }),
        recordAppLog({
          level: "ERROR",
          source: "serper",
          message: `Serper.dev lookup failed for ${lead.companyName}: ${msg}`,
          metadata: { companyLeadId: lead.id, error: msg },
        }),
      ]);
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  if (provider === "GETPROSPECT") {
    const cleanDomain = extractCleanCompanyDomain(lead.domain, lead.website);
    const namedDmFullName = isNamedPerson(targetDm?.fullName)
      ? targetDm.fullName.trim()
      : null;

    try {
      const result = await enrichWithGetProspect({
        apiKey: keys.getProspectApiKey,
        companyName: lead.companyName,
        domain: cleanDomain,
        website: lead.website,
        companyLinkedinUrl: lead.linkedinUrl,
        fullName: namedDmFullName,
        linkedinUrl: targetDm?.linkedinProfileUrl || null,
      });

      if (!result) {
        await Promise.all([
          recordApiUsage({
            provider: "getprospect",
            operation: "enrich_not_found",
            modelOrActor: "getprospect_v2",
            status: "SUCCESS",
            unitsCount: 0,
            durationMs: Date.now() - startedAt,
            userId: auth.user.id,
          }),
          recordAppLog({
            level: "INFO",
            source: "getprospect",
            message: `GetProspect found no email or phone for ${lead.companyName} (0 credits used).`,
            metadata: { companyLeadId: lead.id, domain: cleanDomain },
          }),
        ]);
        return NextResponse.json({
          status: "not_found",
          message:
            "GetProspect found no verified email or phone for this company/decision-maker (0 credits used).",
        });
      }

      const gpFullName =
        result.fullName ||
        [result.firstName, result.lastName].filter(Boolean).join(" ").trim() ||
        "Decision Maker";

      await prisma.$transaction(async (tx) => {
        if (targetDm) {
          const targetWasPlaceholder = !isNamedPerson(targetDm.fullName);
          await tx.decisionMaker.update({
            where: { id: targetDm.id },
            data: {
              ...(targetWasPlaceholder && gpFullName !== "Decision Maker"
                ? { fullName: gpFullName }
                : {}),
              ...(result.email ? { secondaryEmail: result.email } : {}),
              ...(result.phone ? { secondaryPhone: result.phone } : {}),
              ...(result.linkedinUrl && !targetDm.linkedinProfileUrl
                ? { linkedinProfileUrl: result.linkedinUrl }
                : {}),
              ...(result.position &&
              (!targetDm.designation ||
                /job poster|hiring lead|hr \/ recruiting contact/i.test(
                  targetDm.designation
                ))
                ? { designation: result.position }
                : {}),
              verificationSource: "GETPROSPECT",
            },
          });
        } else if (result.email || result.phone) {
          await tx.decisionMaker.create({
            data: {
              companyLeadId: lead.id,
              fullName: gpFullName,
              designation: result.position || "Decision Maker",
              email: result.email,
              emailStatus: result.email ? "verified" : null,
              secondaryEmail: result.email,
              ...(result.phone
                ? {
                    phoneOrWhatsapp: result.phone,
                    secondaryPhone: result.phone,
                    phoneSource: "GETPROSPECT",
                    phoneRevealStatus: PhoneRevealStatus.REVEALED,
                  }
                : {}),
              linkedinProfileUrl: result.linkedinUrl,
              verificationSource: "GETPROSPECT",
              confidenceNote: `GetProspect (${result.source})`,
            },
          });
        }

        await tx.companyLead.update({
          where: { id: lead.id },
          data: {
            ...(result.email ? { getProspectEmail: result.email } : {}),
            ...(result.phone ? { getProspectPhone: result.phone } : {}),
            ...(result.resolvedDomain && !lead.domain
              ? { domain: result.resolvedDomain }
              : {}),
            ...(result.email && !lead.secondaryEmail
              ? {
                  secondaryEmail: result.email,
                  secondaryEmailSource: "GETPROSPECT",
                }
              : {}),
            ...(result.phone && !lead.secondaryPhone
              ? {
                  secondaryPhone: result.phone,
                  secondaryPhoneSource: "GETPROSPECT",
                }
              : {}),
            updatedByUserId: auth.user.id,
          },
        });
      });

      const updatedLead = await prisma.companyLead.findUnique({
        where: { id: lead.id },
        include: {
          jobSignals: { orderBy: { discoveredAt: "desc" } },
          decisionMakers: { orderBy: { createdAt: "asc" } },
          outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
          createdByUser: { select: { id: true, fullName: true, email: true } },
          updatedByUser: { select: { id: true, fullName: true, email: true } },
        },
      });

      await Promise.all([
        recordApiUsage({
          provider: "getprospect",
          operation: result.source,
          modelOrActor: "getprospect_v2",
          status: "SUCCESS",
          unitsCount: Math.max(1, result.creditsUsed),
          durationMs: Date.now() - startedAt,
          userId: auth.user.id,
        }),
        recordActivityLog({
          userId: auth.user.id,
          companyLeadId: lead.id,
          action: "GETPROSPECT_ENRICH",
          details: `${auth.user.email} enriched ${lead.companyName} via GetProspect (${result.source}): email=${
            result.email || "none"
          }, phone=${result.phone || "none"}`,
          metadata: {
            provider: "GETPROSPECT",
            source: result.source,
            email: result.email,
            phone: result.phone,
            creditsUsed: result.creditsUsed,
          },
        }),
        recordAppLog({
          level: "INFO",
          source: "getprospect",
          message: `GetProspect enriched ${lead.companyName} (${result.source}): email=${
            result.email || "none"
          }, phone=${result.phone || "none"}`,
          metadata: {
            companyLeadId: lead.id,
            email: result.email,
            phone: result.phone,
            creditsUsed: result.creditsUsed,
          },
        }),
      ]);

      return NextResponse.json({
        status: "completed",
        getProspectEmail: result.email,
        getProspectPhone: result.phone,
        secondaryEmail: result.email,
        secondaryPhone: result.phone,
        source: "GETPROSPECT",
        lead: updatedLead,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await Promise.all([
        recordApiUsage({
          provider: "getprospect",
          operation: "enrich",
          modelOrActor: "getprospect_v2",
          status: "ERROR",
          durationMs: Date.now() - startedAt,
          errorMessage: msg,
          userId: auth.user.id,
        }),
        recordAppLog({
          level: "ERROR",
          source: "getprospect",
          message: `GetProspect lookup failed for ${lead.companyName}: ${msg}`,
          metadata: { companyLeadId: lead.id, error: msg },
        }),
      ]);
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  if (provider === "HUNTER") {
    const normalizedDomain =
      extractCleanCompanyDomain(lead.domain, lead.website) ?? undefined;
    const namedDmFullName = isNamedPerson(targetDm?.fullName)
      ? targetDm.fullName.trim()
      : null;

    const targetDesignation =
      (namedDmFullName && targetDm?.designation?.trim()) ||
      "Founder / CEO / HR";

    try {
      const result = await enrichWithHunter({
        apiKey: keys.hunterApiKey,
        companyName: lead.companyName,
        domain: normalizedDomain,
        fullName: namedDmFullName,
        targetDesignation,
      });

      if (!result) {
        await Promise.all([
          recordApiUsage({
            provider: "hunter",
            operation: "enrich_not_found",
            modelOrActor: "hunter_v2",
            status: "SUCCESS",
            unitsCount: 0,
            durationMs: Date.now() - startedAt,
            userId: auth.user.id,
          }),
          recordAppLog({
            level: "INFO",
            source: "hunter",
            message: `Hunter.io found no email for ${lead.companyName} (0 credits used).`,
            metadata: { companyLeadId: lead.id, domain: normalizedDomain, targetDesignation },
          }),
        ]);
        return NextResponse.json({
          status: "not_found",
          message:
            "Hunter found no email for this company/designation (0 credits used).",
        });
      }

      const hunterFullName =
        [result.firstName, result.lastName].filter(Boolean).join(" ").trim() ||
        "Decision Maker";

      await prisma.$transaction(async (tx) => {
        if (targetDm) {
          await tx.decisionMaker.update({
            where: { id: targetDm.id },
            data: {
              ...(result.email ? { secondaryEmail: result.email } : {}),
              ...(result.phone && !targetDm.secondaryPhone
                ? { secondaryPhone: result.phone }
                : {}),
              ...(result.linkedinUrl && !targetDm.linkedinProfileUrl
                ? { linkedinProfileUrl: result.linkedinUrl }
                : {}),
              ...(result.position && !targetDm.designation
                ? { designation: result.position }
                : {}),
              verificationSource: "HUNTER",
            },
          });
        } else if (result.email || result.phone) {
          await tx.decisionMaker.create({
            data: {
              companyLeadId: lead.id,
              fullName: hunterFullName,
              designation: result.position || "Decision Maker",
              email: result.email,
              emailStatus: result.email ? "verified" : null,
              secondaryEmail: result.email,
              ...(result.phone ? { secondaryPhone: result.phone } : {}),
              linkedinProfileUrl: result.linkedinUrl,
              verificationSource: "HUNTER",
              confidenceNote: `Hunter.io (${result.source}, score ${result.confidence})`,
            },
          });
        }

        await tx.companyLead.update({
          where: { id: lead.id },
          data: {
            ...(result.email ? { hunterEmail: result.email } : {}),
            ...(result.phone ? { hunterPhone: result.phone } : {}),
            ...(result.email && !lead.secondaryEmail
              ? {
                  secondaryEmail: result.email,
                  secondaryEmailSource: "HUNTER",
                }
              : {}),
            ...(result.phone && !lead.secondaryPhone
              ? {
                  secondaryPhone: result.phone,
                  secondaryPhoneSource: "HUNTER",
                }
              : {}),
            updatedByUserId: auth.user.id,
          },
        });
      });

      const updatedLead = await prisma.companyLead.findUnique({
        where: { id: lead.id },
        include: {
          jobSignals: { orderBy: { discoveredAt: "desc" } },
          decisionMakers: { orderBy: { createdAt: "asc" } },
          outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
          createdByUser: { select: { id: true, fullName: true, email: true } },
          updatedByUser: { select: { id: true, fullName: true, email: true } },
        },
      });

      await Promise.all([
        recordApiUsage({
          provider: "hunter",
          operation: result.source,
          modelOrActor: "hunter_v2",
          status: "SUCCESS",
          unitsCount: 1,
          durationMs: Date.now() - startedAt,
          userId: auth.user.id,
        }),
        recordActivityLog({
          userId: auth.user.id,
          companyLeadId: lead.id,
          action: "HUNTER_ENRICH",
          details: `${auth.user.email} enriched ${lead.companyName} via Hunter.io (${result.source}): ${result.email}`,
          metadata: {
            provider: "HUNTER",
            source: result.source,
            email: result.email,
            phone: result.phone,
            confidence: result.confidence,
          },
        }),
        recordAppLog({
          level: "INFO",
          source: "hunter",
          message: `Hunter.io enriched ${lead.companyName} (${result.source}): ${result.email}`,
          metadata: { companyLeadId: lead.id, email: result.email, confidence: result.confidence },
        }),
      ]);

      return NextResponse.json({
        status: "completed",
        hunterEmail: result.email,
        hunterPhone: result.phone,
        secondaryEmail: result.email,
        secondaryPhone: result.phone,
        source: "HUNTER",
        lead: updatedLead,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await Promise.all([
        recordApiUsage({
          provider: "hunter",
          operation: "enrich",
          modelOrActor: "hunter_v2",
          status: "ERROR",
          durationMs: Date.now() - startedAt,
          errorMessage: msg,
          userId: auth.user.id,
        }),
        recordAppLog({
          level: "ERROR",
          source: "hunter",
          message: `Hunter.io lookup failed for ${lead.companyName}: ${msg}`,
          metadata: { companyLeadId: lead.id, error: msg },
        }),
      ]);
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  }

  // SIGNALHIRE (Async Callback)
  const dmLinkedin = lead.decisionMakers
    .map((d) => d.linkedinProfileUrl?.trim())
    .find(Boolean);
  const dmEmail = lead.decisionMakers.map((d) => d.email?.trim()).find(Boolean);
  const dmPhone = lead.decisionMakers
    .map((d) => d.phoneOrWhatsapp?.trim())
    .find(Boolean);
  const posterLinkedin = lead.jobSignals
    .map((j) => j.jobPosterProfileUrl?.trim())
    .find(Boolean);

  const targetItem =
    targetDm?.linkedinProfileUrl?.trim() ||
    targetDm?.email?.trim() ||
    targetDm?.phoneOrWhatsapp?.trim() ||
    dmLinkedin ||
    dmEmail ||
    dmPhone ||
    posterLinkedin ||
    lead.secondaryEmail?.trim() ||
    lead.secondaryPhone?.trim() ||
    lead.linkedinUrl?.trim() ||
    "";

  if (!targetItem) {
    await recordAppLog({
      level: "WARN",
      source: "signalhire",
      message: `SignalHire skipped for ${lead.companyName}: no LinkedIn URL, email, or phone number found on lead.`,
      metadata: { companyLeadId: lead.id, userId: auth.user.id },
    });
    return NextResponse.json(
      {
        error:
          "SignalHire requires a LinkedIn URL, email, or phone number on the lead.",
      },
      { status: 400 }
    );
  }

  const forwardedHost = req.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const forwardedProto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  const inferredOrigin = forwardedHost
    ? `${forwardedProto}://${forwardedHost}`
    : req.nextUrl.origin;

  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    inferredOrigin
  ).replace(/\/$/, "");
  const callbackUrl = `${baseUrl}/api/webhooks/signalhire`;

  await recordAppLog({
    level: "INFO",
    source: "signalhire",
    message: `Sending SignalHire lookup for ${lead.companyName} (item=${targetItem})`,
    metadata: {
      companyLeadId: lead.id,
      targetItem,
      callbackUrl,
      userId: auth.user.id,
    },
  });

  try {
    const { requestId } = await requestSignalHireLookup({
      apiKey: keys.signalHireApiKey,
      item: targetItem,
      callbackUrl,
    });

    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        signalHireRequestId: requestId,
        updatedByUserId: auth.user.id,
      },
    });

    await Promise.all([
      recordApiUsage({
        provider: "signalhire",
        operation: "candidate_search",
        modelOrActor: "signalhire_v1",
        status: "SUCCESS",
        unitsCount: 1,
        durationMs: Date.now() - startedAt,
        userId: auth.user.id,
      }),
      recordActivityLog({
        userId: auth.user.id,
        companyLeadId: lead.id,
        action: "SIGNALHIRE_REQUESTED",
        details: `${auth.user.email} requested SignalHire lookup for ${lead.companyName} (requestId=${requestId}).`,
        metadata: { provider: "SIGNALHIRE", requestId, targetItem, callbackUrl },
      }),
      recordAppLog({
        level: "INFO",
        source: "signalhire",
        message: `SignalHire accepted lookup for ${lead.companyName} (requestId=${requestId}).`,
        metadata: { companyLeadId: lead.id, requestId, targetItem, callbackUrl },
      }),
    ]);

    return NextResponse.json({
      status: "pending",
      requestId,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[SignalHire] Lookup failed for ${lead.companyName}:`, msg);
    await Promise.all([
      recordApiUsage({
        provider: "signalhire",
        operation: "candidate_search",
        modelOrActor: "signalhire_v1",
        status: "ERROR",
        durationMs: Date.now() - startedAt,
        errorMessage: msg,
        userId: auth.user.id,
      }),
      recordAppLog({
        level: "ERROR",
        source: "signalhire",
        message: `SignalHire lookup failed for ${lead.companyName}: ${msg}`,
        metadata: {
          companyLeadId: lead.id,
          targetItem,
          callbackUrl,
          error: msg,
        },
      }),
    ]);
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
