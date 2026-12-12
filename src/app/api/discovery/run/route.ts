import { NextRequest, NextResponse } from "next/server";
import { DateFilterType, SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeQueryHash } from "@/lib/dateFilter";
import { enqueueSearchRun } from "@/lib/queue";
import { guardApprovedUser } from "@/lib/auth";
import { getConfiguredGeminiModel, getPipelineConfig } from "@/lib/settings";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { PORTAL_OPTIONS } from "@/lib/utils";
import { resolveCanonicalDomain } from "@/lib/industryDomains";
import { normalizeCompanySizeTiers } from "@/lib/companySizeTiers";
import { enforceApiQuota, quotaErrorResponse } from "@/lib/quota";
import {
  GENERIC_STAGE_LABELS,
  sanitizeSearchRunForUser,
} from "@/lib/runSanitizer";

export const dynamic = "force-dynamic";

interface RunDiscoveryBody {
  industryDomain?: string;
  targetRoles?: string[];
  locations?: string[];
  portals?: string[];
  platforms?: string[];
  companySizeTiers?: string[];
  excludeConsultancies?: boolean;
  dateFilterType?: DateFilterType;
  postedWithin?: string;
  customStartDate?: string | null;
  customEndDate?: string | null;
  jobsPerPortal?: number;
  maxChargeUsd?: number;
  forceRefresh?: boolean;
  campaignId?: string;
}

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;

function normalizeDateFilter(
  dateFilterType?: DateFilterType,
  postedWithin?: string
): DateFilterType {
  const validDateFilters = Object.values(DateFilterType);
  if (dateFilterType && validDateFilters.includes(dateFilterType)) {
    return dateFilterType;
  }
  switch ((postedWithin || "").toLowerCase().trim()) {
    case "24h":
      return DateFilterType.PAST_24H;
    case "3d":
      return DateFilterType.PAST_3D;
    case "7d":
      return DateFilterType.PAST_7D;
    case "14d":
      return DateFilterType.PAST_14D;
    case "30d":
      return DateFilterType.PAST_30D;
    default:
      return DateFilterType.PAST_7D;
  }
}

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

  const rawSelectedPortals = Array.isArray(body.portals)
    ? body.portals
    : Array.isArray(body.platforms)
    ? body.platforms
    : [];
  const allowedPortalMap = new Map<string, string>(
    PORTAL_OPTIONS.map((p) => [p.toLowerCase(), p])
  );
  const portals = Array.from(
    new Set(
      rawSelectedPortals
        .map((p) => allowedPortalMap.get(String(p).trim().toLowerCase()))
        .filter((p): p is string => Boolean(p))
    )
  );

  const companySizeTiers = normalizeCompanySizeTiers(body.companySizeTiers);

  const excludeConsultancies =
    body.excludeConsultancies !== undefined
      ? Boolean(body.excludeConsultancies)
      : true;

  const dateFilterType = normalizeDateFilter(body.dateFilterType, body.postedWithin);

  if (locations.length === 0 || portals.length === 0) {
    return NextResponse.json(
      {
        error: "Please select at least one City / Cluster location and one job portal.",
      },
      { status: 400 }
    );
  }

  const pipelineConfig = await getPipelineConfig();
  const targetLeadsPerRun = pipelineConfig.targetLeadsPerRun;
  const jobsPerPortal = Math.max(
    1,
    Math.ceil(targetLeadsPerRun / portals.length)
  );
  const maxChargeUsd =
    typeof body.maxChargeUsd === "number" && body.maxChargeUsd > 0
      ? Math.min(5, body.maxChargeUsd)
      : 1.0;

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
    companySizeTiers,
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
          searchRun: sanitizeSearchRunForUser(cachedRun, auth.user.role),
        });
      }
    }

    // Active AI model comes strictly from Admin SystemSetting configuration
    const activeModel = await getConfiguredGeminiModel();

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
        companySizeTiers,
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
        progressPercent: 10,
        currentStage: GENERIC_STAGE_LABELS.INITIALIZING,
        statusMessage: `Queued ${industryDomain} (target ${targetLeadsPerRun} leads across ${portals.join(", ")})...`,
      },
    });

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
        searchRun: sanitizeSearchRunForUser(searchRun, auth.user.role),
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
