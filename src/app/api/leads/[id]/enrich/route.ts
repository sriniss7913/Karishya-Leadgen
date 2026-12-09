import { NextRequest, NextResponse } from "next/server";
import { ApifyDeepScanStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { enrichCompanyViaApollo } from "@/services/apolloEnrichment";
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

  let body: { force?: boolean } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    // Ignore empty/non-JSON body
  }

  try {
    const existingLead = await prisma.companyLead.findUnique({
      where: { id },
      include: { decisionMakers: true },
    });
    if (!existingLead) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const alreadyHasDirect = hasVerifiedDirectContact(
      existingLead.decisionMakers
    );
    if (
      !body.force &&
      (existingLead.apifyDeepScanStatus !== ApifyDeepScanStatus.FAILED_OR_EMPTY ||
        alreadyHasDirect)
    ) {
      return NextResponse.json(
        {
          error:
            "Apollo enrichment is guarded: only leads with FAILED_OR_EMPTY after Apify Tiers 1-2 (and no direct contact) can be enriched unless force=true.",
        },
        { status: 400 }
      );
    }

    const quota = await enforceApiQuota(auth.user.id, 1);
    const result = await enrichCompanyViaApollo(id, { force: true });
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

    await recordActivityLog({
      userId: auth.user.id,
      companyLeadId: id,
      action: "CONTACT_ENRICHMENT_APOLLO",
      details: `${auth.user.email} triggered Apollo enrichment for ${existingLead.companyName}.`,
    });

    return NextResponse.json({ ...result, quota, lead });
  } catch (err) {
    const qRes = quotaErrorResponse(err);
    if (qRes) return qRes;
    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `POST /api/leads/${id}/enrich failed: ${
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
