import { NextRequest, NextResponse } from "next/server";
import { ApifyDeepScanStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  enrichCompanyViaApollo,
  triggerPhoneRevealForDecisionMaker,
} from "@/services/apolloEnrichment";
import { hasVerifiedDirectContact } from "@/services/contactEnrichment";
import { guardApprovedUser } from "@/lib/auth";
import { enforceApiQuota, quotaErrorResponse } from "@/lib/quota";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  let body: { includePhoneReveal?: boolean; force?: boolean } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) {
      body = JSON.parse(raw);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const includePhoneReveal = Boolean(body.includePhoneReveal);
  const force = Boolean(body.force);

  try {
    const existingLead = await prisma.companyLead.findUnique({
      where: { id },
      include: { decisionMakers: { orderBy: { createdAt: "asc" } } },
    });

    if (!existingLead) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const alreadyHasDirect = hasVerifiedDirectContact(
      existingLead.decisionMakers
    );

    if (
      !force &&
      (existingLead.apifyDeepScanStatus !== ApifyDeepScanStatus.FAILED_OR_EMPTY ||
        alreadyHasDirect)
    ) {
      return NextResponse.json(
        {
          error:
            "Manual Apollo enrichment is restricted to leads where automated Apify Tiers 1-2 finished empty (apifyDeepScanStatus = FAILED_OR_EMPTY) and no direct contact exists.",
        },
        { status: 400 }
      );
    }

    const quota = await enforceApiQuota(auth.user.id, 1);
    const result = await enrichCompanyViaApollo(id, { force: true });

    let phoneRevealResult: {
      status: string;
      phoneOrWhatsapp: string | null;
      warning?: string;
    } | null = null;

    if (includePhoneReveal && !result.skipped) {
      const refreshedDms = await prisma.decisionMaker.findMany({
        where: { companyLeadId: id },
        orderBy: { createdAt: "asc" },
      });
      const targetDm = refreshedDms.find((d) => !d.phoneOrWhatsapp?.trim());
      if (targetDm) {
        const baseAppUrl =
          process.env.NEXT_PUBLIC_APP_URL?.trim() ||
          req.nextUrl.origin ||
          "http://localhost:3000";
        phoneRevealResult = await triggerPhoneRevealForDecisionMaker(
          targetDm.id,
          baseAppUrl
        );
      }
    }

    await prisma.companyLead.update({
      where: { id },
      data: { updatedByUserId: auth.user.id },
    });

    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
        createdByUser: { select: { id: true, fullName: true, email: true } },
        updatedByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    await Promise.all([
      recordAppLog({
        level: "INFO",
        source: "apollo",
        message: `Manual Tier 3 Apollo enrichment triggered by ${auth.user.email} for ${existingLead.companyName} (includePhoneReveal=${includePhoneReveal})`,
        metadata: {
          leadId: id,
          userId: auth.user.id,
          decisionMakersAdded: result.decisionMakersAdded,
        },
      }),
      recordActivityLog({
        userId: auth.user.id,
        companyLeadId: id,
        action: "CONTACT_ENRICHMENT_APOLLO",
        details: `${auth.user.email} triggered Apollo lookup for ${existingLead.companyName} (+${result.decisionMakersAdded} contact(s)).`,
        metadata: { includePhoneReveal },
      }),
    ]);

    return NextResponse.json({
      ...result,
      phoneRevealResult,
      quota,
      lead,
    });
  } catch (err) {
    const qRes = quotaErrorResponse(err);
    if (qRes) return qRes;
    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `POST /api/leads/${id}/enrich-apollo failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      metadata: { userId: auth.user.id, leadId: id },
    });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to enrich company lead via Apollo.",
      },
      { status: 500 }
    );
  }
}
