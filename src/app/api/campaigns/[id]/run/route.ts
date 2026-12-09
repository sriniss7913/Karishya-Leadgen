import { NextRequest, NextResponse } from "next/server";
import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeQueryHash } from "@/lib/dateFilter";
import { enqueueSearchRun } from "@/lib/queue";
import { guardApprovedUser } from "@/lib/auth";
import { getConfiguredGeminiModel } from "@/lib/settings";
import { enforceApiQuota, quotaErrorResponse } from "@/lib/quota";
import { recordActivityLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  try {
    const campaign = await prisma.searchCampaign.findUnique({ where: { id } });
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    const quota = await enforceApiQuota(auth.user.id, 5);

    const portalCount = Math.max(1, campaign.portals.length);
    const jobsPerPortal = Math.max(1, Math.ceil(100 / portalCount));

    const queryHash = computeQueryHash({
      industryDomain: campaign.industryDomain,
      targetRoles: campaign.targetRoles,
      locations: campaign.locations,
      portals: campaign.portals,
      excludeConsultancies: true,
      dateFilterType: campaign.dateFilterType,
      jobsPerPortal,
    });

    const searchRun = await prisma.searchRun.create({
      data: {
        campaignId: campaign.id,
        triggeredByUserId: auth.user.id,
        industryDomain: campaign.industryDomain,
        targetRoles: campaign.targetRoles,
        locations: campaign.locations,
        portals: campaign.portals,
        excludeConsultancies: true,
        jobsPerPortal,
        queryHash,
        dateFilterType: campaign.dateFilterType,
        maxChargeUsd: 1.0,
        status: SearchRunStatus.QUEUED,
        progressPercent: 5,
        statusMessage: `Queued campaign "${campaign.name}" (${campaign.industryDomain})...`,
      },
    });

    const configuredModel = await getConfiguredGeminiModel();
    await enqueueSearchRun(searchRun.id, configuredModel);

    await recordActivityLog({
      userId: auth.user.id,
      action: "CAMPAIGN_RUN_QUEUED",
      details: `${auth.user.email} triggered campaign "${campaign.name}" (${campaign.industryDomain}).`,
      metadata: { campaignId: campaign.id, searchRunId: searchRun.id },
    });

    return NextResponse.json(
      {
        campaign,
        searchRunId: searchRun.id,
        quota,
        searchRun,
      },
      { status: 202 }
    );
  } catch (err) {
    const qRes = quotaErrorResponse(err);
    if (qRes) return qRes;

    console.error("POST /api/campaigns/[id]/run failed:", err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to enqueue campaign.",
      },
      { status: 500 }
    );
  }
}
