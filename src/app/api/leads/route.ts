import { NextRequest, NextResponse } from "next/server";
import { LeadStatus, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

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

    if (portalParam && portalParam !== "ALL") {
      where.jobSignals = {
        some: {
          portalSource: { equals: portalParam, mode: "insensitive" },
          ...(locationParam?.trim()
            ? { location: { contains: locationParam.trim(), mode: "insensitive" } }
            : {}),
        },
      };
    } else if (locationParam && locationParam.trim()) {
      where.jobSignals = {
        some: {
          location: { contains: locationParam.trim(), mode: "insensitive" },
        },
      };
    }

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      leads,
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
            orderBy: { discoveredAt: "desc" },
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
