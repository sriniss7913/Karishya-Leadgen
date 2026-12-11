import { NextRequest, NextResponse } from "next/server";
import { DateFilterType, LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";
import { resolveDateWindow } from "@/lib/dateFilter";
import {
  CANONICAL_INDUSTRY_DOMAINS,
  getDomainFilterValues,
  resolveCanonicalDomain,
} from "@/lib/industryDomains";
import { recordActivityLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

const ALLOWED_POSTED_WITHIN = new Set<DateFilterType>([
  DateFilterType.PAST_24H,
  DateFilterType.PAST_3D,
  DateFilterType.PAST_7D,
  DateFilterType.PAST_14D,
  DateFilterType.PAST_30D,
]);

export async function GET(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const sp = req.nextUrl.searchParams;
    const statusParam = sp.get("status");
    const portalParam = sp.get("portal");
    const locationParam = sp.get("location");
    const minScoreParam = sp.get("minScore");
    const searchParam = sp.get("search");
    const blacklistedParam = sp.get("blacklisted");
    const postedWithinParam = sp.get("postedWithin");
    const industryDomainParam = sp.get("industryDomain");
    const employeeSizeParam = sp.get("employeeSize");
    const under3000Param = sp.get("under3000");
    const gmailOnlyParam = sp.get("gmailOnly");
    const sortByParam = sp.get("sortBy");

    const isBlacklisted = blacklistedParam === "true";

    const andClauses: Prisma.CompanyLeadWhereInput[] = [];
    const where: Prisma.CompanyLeadWhereInput = {
      isBlacklisted,
    };

    if (industryDomainParam && industryDomainParam !== "ALL") {
      where.industryDomain = { in: getDomainFilterValues(industryDomainParam) };
    }

    if (
      statusParam &&
      statusParam !== "ALL" &&
      Object.values(LeadStatus).includes(statusParam as LeadStatus)
    ) {
      where.status = statusParam as LeadStatus;
    }

    if (minScoreParam) {
      const parsed = Number.parseInt(minScoreParam, 10);
      if (!Number.isNaN(parsed) && parsed > 0) {
        where.leadScore = { gte: parsed };
      }
    }

    const SME_BUCKET_BOUNDS: Record<string, [number, number]> = {
      "1-50": [1, 50],
      "51-200": [51, 200],
      "201-500": [201, 500],
      "501-1000": [501, 1000],
      "1001-3000": [1001, 3000],
    };

    if (employeeSizeParam && SME_BUCKET_BOUNDS[employeeSizeParam]) {
      const [minEmp, maxEmp] = SME_BUCKET_BOUNDS[employeeSizeParam];
      andClauses.push({
        OR: [
          { companySizeLabel: employeeSizeParam },
          { employeeCount: { gte: minEmp, lte: maxEmp } },
        ],
      });
    } else if (under3000Param !== "false") {
      andClauses.push({
        OR: [{ employeeCount: null }, { employeeCount: { lte: 3000 } }],
      });
    }

    if (gmailOnlyParam === "true") {
      andClauses.push({
        decisionMakers: {
          some: {
            email: { endsWith: "@gmail.com", mode: "insensitive" },
          },
        },
      });
    }

    if (searchParam && searchParam.trim()) {
      const q = searchParam.trim();
      andClauses.push({
        OR: [
          { companyName: { contains: q, mode: "insensitive" } },
          { industry: { contains: q, mode: "insensitive" } },
          { industryDomain: { contains: q, mode: "insensitive" } },
          {
            jobSignals: {
              some: { jobTitle: { contains: q, mode: "insensitive" } },
            },
          },
          {
            decisionMakers: {
              some: { fullName: { contains: q, mode: "insensitive" } },
            },
          },
        ],
      });
    }

    if (andClauses.length > 0) {
      where.AND = andClauses;
    }

    const postedWithin =
      postedWithinParam &&
      ALLOWED_POSTED_WITHIN.has(postedWithinParam as DateFilterType)
        ? (postedWithinParam as DateFilterType)
        : null;

    const dateCutoff = postedWithin
      ? resolveDateWindow(postedWithin).startDate
      : null;

    const signalFilter: Prisma.JobSignalWhereInput = {};
    if (portalParam && portalParam !== "ALL") {
      signalFilter.portalSource = { equals: portalParam, mode: "insensitive" };
    }
    if (locationParam && locationParam.trim()) {
      signalFilter.location = {
        contains: locationParam.trim(),
        mode: "insensitive",
      };
    }
    if (dateCutoff) {
      signalFilter.OR = [
        { postedAt: { gte: dateCutoff } },
        { postedAt: null, discoveredAt: { gte: dateCutoff } },
      ];
    }

    if (Object.keys(signalFilter).length > 0) {
      where.jobSignals = { some: signalFilter };
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      rawLeads,
      totalActive,
      newToday,
      enrichedContacts,
      convertedClients,
      blacklistedCount,
      groupedDomains,
    ] = await Promise.all([
      prisma.companyLead.findMany({
        where,
        include: {
          jobSignals: {
            ...(dateCutoff
              ? {
                  where: {
                    OR: [
                      { postedAt: { gte: dateCutoff } },
                      { postedAt: null, discoveredAt: { gte: dateCutoff } },
                    ],
                  },
                }
              : {}),
            orderBy: [{ postedAt: "desc" }, { discoveredAt: "desc" }],
          },
          decisionMakers: {
            orderBy: { createdAt: "asc" },
          },
          outreachLogs: {
            orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }],
          },
          createdByUser: {
            select: { id: true, fullName: true, email: true },
          },
          updatedByUser: {
            select: { id: true, fullName: true, email: true },
          },
        },
        orderBy: [{ leadScore: "desc" }, { updatedAt: "desc" }],
      }),
      prisma.companyLead.count({
        where: { isBlacklisted: false },
      }),
      prisma.companyLead.count({
        where: {
          isBlacklisted: false,
          createdAt: { gte: startOfToday },
        },
      }),
      prisma.decisionMaker.count({
        where: {
          companyLead: { isBlacklisted: false },
        },
      }),
      prisma.companyLead.count({
        where: {
          isBlacklisted: false,
          status: LeadStatus.CONVERTED_TO_CLIENT,
        },
      }),
      prisma.companyLead.count({
        where: { isBlacklisted: true },
      }),
      prisma.companyLead.groupBy({
        by: ["industryDomain"],
        where: { isBlacklisted: false },
        _count: { _all: true },
      }),
    ]);

    const domainCounts: Record<string, number> = {};
    for (const d of CANONICAL_INDUSTRY_DOMAINS) {
      domainCounts[d] = 0;
    }
    for (const row of groupedDomains) {
      const canonical = resolveCanonicalDomain(row.industryDomain);
      domainCounts[canonical] = (domainCounts[canonical] ?? 0) + row._count._all;
    }

    const filteredLeads = dateCutoff
      ? rawLeads.filter((l) => l.jobSignals.length > 0)
      : rawLeads;

    const leads =
      sortByParam === "postedAt"
        ? [...filteredLeads].sort((a, b) => {
            const aTs = a.jobSignals[0]?.postedAt
              ? new Date(a.jobSignals[0].postedAt).getTime()
              : a.jobSignals[0]?.discoveredAt
              ? new Date(a.jobSignals[0].discoveredAt).getTime()
              : 0;
            const bTs = b.jobSignals[0]?.postedAt
              ? new Date(b.jobSignals[0].postedAt).getTime()
              : b.jobSignals[0]?.discoveredAt
              ? new Date(b.jobSignals[0].discoveredAt).getTime()
              : 0;
            return bTs - aTs;
          })
        : sortByParam === "scrapedAt"
        ? [...filteredLeads].sort((a, b) => {
            const aTs = new Date(
              a.jobSignals[0]?.discoveredAt ?? a.createdAt
            ).getTime();
            const bTs = new Date(
              b.jobSignals[0]?.discoveredAt ?? b.createdAt
            ).getTime();
            return bTs - aTs;
          })
        : filteredLeads;

    return NextResponse.json({
      leads,
      domainCounts,
      kpis: {
        totalActive,
        newToday,
        enrichedContacts,
        convertedClients,
        blacklistedCount,
      },
    });
  } catch (err) {
    console.error("GET /api/leads failed:", err);
    return NextResponse.json(
      { error: "Failed to load leads from database." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: { leadIds?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const leadIds = Array.isArray(body.leadIds)
    ? Array.from(
        new Set(body.leadIds.map((id) => String(id).trim()).filter(Boolean))
      )
    : [];

  if (leadIds.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one lead ID to delete." },
      { status: 400 }
    );
  }

  try {
    const result = await prisma.companyLead.deleteMany({
      where: { id: { in: leadIds } },
    });

    await recordActivityLog({
      userId: auth.user.id,
      action: "BULK_LEAD_DELETED",
      details: `${auth.user.email} removed ${result.count} lead(s).`,
      metadata: { deletedCount: result.count, leadIds },
    });

    return NextResponse.json({
      ok: true,
      deletedCount: result.count,
      deletedIds: leadIds,
    });
  } catch (err) {
    console.error("DELETE /api/leads failed:", err);
    return NextResponse.json(
      { error: "Failed to delete selected leads." },
      { status: 500 }
    );
  }
}
