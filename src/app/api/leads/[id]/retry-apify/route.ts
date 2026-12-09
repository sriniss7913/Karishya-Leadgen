import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enrichLeadWithApifyTiers } from "@/services/contactEnrichment";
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

  try {
    const existing = await prisma.companyLead.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const quota = await enforceApiQuota(auth.user.id, 1);
    const result = await enrichLeadWithApifyTiers(id);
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
        source: "apify",
        message: `Manual Retry Apify Tiers 1-2 by ${auth.user.email} for ${existing.companyName}: status=${result.status}`,
        metadata: { leadId: id, userId: auth.user.id },
      }),
      recordActivityLog({
        userId: auth.user.id,
        companyLeadId: id,
        action: "CONTACT_ENRICHMENT_APIFY",
        details: `${auth.user.email} ran manual Find Contact (Apify Tiers 1-2) for ${existing.companyName}: ${result.status}.`,
      }),
    ]);

    return NextResponse.json({ ...result, quota, lead });
  } catch (err) {
    const qRes = quotaErrorResponse(err);
    if (qRes) return qRes;
    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `POST /api/leads/${id}/retry-apify failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      metadata: { userId: auth.user.id, leadId: id },
    });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to retry Apify contact enrichment.",
      },
      { status: 500 }
    );
  }
}
