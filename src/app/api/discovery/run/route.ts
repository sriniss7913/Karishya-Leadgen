import { NextRequest, NextResponse } from "next/server";
import { DateFilterType, SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeQueryHash } from "@/lib/dateFilter";
import { enqueueSearchRun } from "@/lib/queue";
import { guardApprovedUser } from "@/lib/auth";
import { getConfiguredGeminiModel } from "@/lib/settings";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { isSupportedGeminiModel } from "@/lib/utils";
import { resolveCanonicalDomain } from "@/lib/industryDomains";
import { enforceApiQuota, quotaErrorResponse } from "@/lib/quota";

export const dynamic = "force-dynamic";

interface RunDiscoveryBody {
  industryDomain?: string;
  targetRoles?: string[];
  locations?: string[];
  portals?: string[];
  excludeConsultancies?: boolean;
  dateFilterType?: DateFilterType;
  customStartDate?: string | null;
  customEndDate?: string | null;
  jobsPerPortal?: number;
  maxChargeUsd?: number;
  model?: string;
  forceRefresh?: boolean;
  campaignId?: string;
}

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: RunDiscoveryBody;
  try {
    body = (await req.json()) as RunDiscoveryBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const industryDomain = resolveCanonicalDomain(body.industryDomain || "IT & Software");
  const rawRoles = Array.isArray(body.targetRoles)
    ? body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
    : [];
  const targetRoles = rawRoles.length > 0 ? rawRoles : [industryDomain];

  const locations = Array.isArray(body.locations)
    ? body.locations.map((l) => String(l).trim()).filter(Boolean)
    : [];
  const portals = Array.isArray(body.portals)
    ? body.portals.map((p) => String(p).trim()).filter(Boolean)
    : ["LinkedIn", "Naukri", "Shine", "Indeed"];
  const excludeConsultancies =
    body.excludeConsultancies !== undefined
      ? Boolean(body.excludeConsultancies)
      : true;

  const validDateFilters = Object.values(DateFilterType);
  const dateFilterType =
    body.dateFilterType && validDateFilters.includes(body.dateFilterType)
      ? body.dateFilterType
      : DateFilterType.PAST_7D;

  const jobsPerPortal =
    body.jobsPerPortal === 50 || body.jobsPerPortal === 25
      ? body.jobsPerPortal
      : 25;
  const maxChargeUsd =
    typeof body.maxChargeUsd === "number" && body.maxChargeUsd > 0
      ? Math.min(5, body.maxChargeUsd)
      : jobsPerPortal === 50
      ? 0.5
      : 0.25;

  if (locations.length === 0 || portals.length === 0) {
    return NextResponse.json(
      {
        error: "Please provide at least one City / Cluster location and one job portal.",
      },
      { status: 400 }
    );
  }

  if (
    dateFilterType === DateFilterType.CUSTOM_RANGE &&
    !body.customStartDate
  ) {
    return NextResponse.json(
      { error: "Custom Date Range requires a From date." },
      { status: 400 }
    );
  }

  const queryHash = computeQueryHash({
    industryDomain,
    targetRoles,
    locations,
    portals,
    excludeConsultancies,
    dateFilterType,
    customStartDate: body.customStartDate ?? null,
    customEndDate: body.customEndDate ?? null,
    jobsPerPortal,
  });

  try {
    // 6-hour duplicate search cache check (0 credits consumed)
    if (!body.forceRefresh) {
      const sixHoursAgo = new Date(Date.now() - SIX_HOURS_MS);
      const cachedRun = await prisma.searchRun.findFirst({
        where: {
          queryHash,
          status: SearchRunStatus.COMPLETED,
          completedAt: { gte: sixHoursAgo },
        },
        orderBy: { completedAt: "desc" },
      });

      if (cachedRun) {
        return NextResponse.json({
          searchRunId: cachedRun.id,
          cached: true,
          searchRun: cachedRun,
        });
      }
    }

    const configuredModel = await getConfiguredGeminiModel();
    if (
      body.model !== undefined &&
      body.model !== null &&
      body.model !== configuredModel &&
      auth.user.role !== "admin"
    ) {
      return NextResponse.json(
        { error: "Only administrators can select or override the AI model." },
        { status: 403 }
      );
    }

    // Enforce Apify domain scrape cost = 5 credits
    const quota = await enforceApiQuota(auth.user.id, 5);

    const customStartDate = body.customStartDate
      ? new Date(body.customStartDate)
      : null;
    const customEndDate = body.customEndDate ? new Date(body.customEndDate) : null;

    const searchRun = await prisma.searchRun.create({
      data: {
        campaignId: body.campaignId ?? null,
        triggeredByUserId: auth.user.id,
        industryDomain,
        targetRoles,
        locations,
        portals,
        excludeConsultancies,
        jobsPerPortal,
        queryHash,
        dateFilterType,
        customStartDate:
          customStartDate && !Number.isNaN(customStartDate.getTime())
            ? customStartDate
            : null,
        customEndDate:
          customEndDate && !Number.isNaN(customEndDate.getTime())
            ? customEndDate
            : null,
        maxChargeUsd,
        status: SearchRunStatus.QUEUED,
        progressPercent: 5,
        statusMessage: `Queued ${industryDomain} extraction (${locations.join(", ")})...`,
      },
    });

    const activeModel =
      auth.user.role === "admin" && isSupportedGeminiModel(body.model)
        ? body.model
        : configuredModel;

    const queueInfo = await enqueueSearchRun(searchRun.id, activeModel);

    await Promise.all([
      recordAppLog({
        level: "INFO",
        source: "pipeline",
        message: `Discovery run ${searchRun.id} (${industryDomain}) queued by ${auth.user.email} (${portals.join(", ")})`,
        metadata: {
          searchRunId: searchRun.id,
          userId: auth.user.id,
          industryDomain,
          queuedVia: queueInfo.queuedVia,
        },
      }),
      recordActivityLog({
        userId: auth.user.id,
        action: "SCRAPE_RUN_STARTED",
        details: `${auth.user.email} started ${industryDomain} domain scrape (${locations.join(", ")}) across ${portals.join(", ")}.`,
        metadata: {
          searchRunId: searchRun.id,
          industryDomain,
          locations,
          portals,
          creditCost: 5,
        },
      }),
    ]);

    return NextResponse.json(
      {
        searchRunId: searchRun.id,
        cached: false,
        queuedVia: queueInfo.queuedVia,
        quota,
        searchRun,
      },
      { status: 202 }
    );
  } catch (err) {
    const qRes = quotaErrorResponse(err);
    if (qRes) return qRes;

    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `POST /api/discovery/run failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      metadata: { userId: auth.user.id },
    });
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to enqueue discovery search run.",
      },
      { status: 500 }
    );
  }
}
