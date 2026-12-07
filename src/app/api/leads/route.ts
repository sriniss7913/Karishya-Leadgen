import { NextRequest, NextResponse } from "next/server";
import { DateFilterType, LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";
import { resolveDateWindow } from "@/lib/dateFilter";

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

    const isBlacklisted = blacklistedParam === "true";

    const where: Prisma.CompanyLeadWhereInput = {
      isBlacklisted,
    };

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

    if (searchParam && searchParam.trim()) {
      const q = searchParam.trim();
      where.OR = [
        { companyName: { contains: q, mode: "insensitive" } },
        { industry: { contains: q, mode: "insensitive" } },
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
      ];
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
      signalFilter.postedAt = { gte: dateCutoff };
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
    ] = await Promise.all([
      prisma.companyLead.findMany({
        where,
        include: {
          jobSignals: {
            ...(dateCutoff ? { where: { postedAt: { gte: dateCutoff } } } : {}),
            orderBy: [{ postedAt: "desc" }, { discoveredAt: "desc" }],
          },
          decisionMakers: {
            orderBy: { createdAt: "asc" },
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
    ]);

    const leads = dateCutoff
      ? rawLeads.filter((l) => l.jobSignals.length > 0)
      : rawLeads;

    return NextResponse.json({
      leads,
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
