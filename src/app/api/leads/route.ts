import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser, verifyPassword } from "@/lib/auth";
import { buildCompanyLeadWhere } from "@/lib/leadFilters";
import {
  CANONICAL_INDUSTRY_DOMAINS,
  resolveCanonicalDomain,
} from "@/lib/industryDomains";
import { recordActivityLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const sp = req.nextUrl.searchParams;
    const trashOnly = sp.get("trash") === "true";

    if (trashOnly && auth.user.role !== "admin") {
      return NextResponse.json(
        { error: "Single-Admin access required to view Trash." },
        { status: 403 }
      );
    }

    const sortByParam = sp.get("sortBy");
    const { where, dateCutoff } = buildCompanyLeadWhere({
      status: sp.get("status"),
      portal: sp.get("portal"),
      location: sp.get("location"),
      minScore: sp.get("minScore"),
      search: sp.get("search"),
      blacklisted: sp.get("blacklisted"),
      postedWithin: sp.get("postedWithin"),
      industryDomain: sp.get("industryDomain"),
      employeeSize: sp.get("employeeSize"),
      under3000: sp.get("under3000"),
      gmailOnly: sp.get("gmailOnly"),
      trashOnly,
    });

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [
      rawLeads,
      totalActive,
      newToday,
      enrichedContacts,
      convertedClients,
      blacklistedCount,
      trashCount,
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
        orderBy: trashOnly
          ? [{ deletedAt: "desc" }, { updatedAt: "desc" }]
          : [{ leadScore: "desc" }, { updatedAt: "desc" }],
      }),
      prisma.companyLead.count({
        where: { isBlacklisted: false, deletedAt: null },
      }),
      prisma.companyLead.count({
        where: {
          isBlacklisted: false,
          deletedAt: null,
          createdAt: { gte: startOfToday },
        },
      }),
      prisma.decisionMaker.count({
        where: {
          deletedAt: null,
          companyLead: { isBlacklisted: false, deletedAt: null },
        },
      }),
      prisma.companyLead.count({
        where: {
          isBlacklisted: false,
          deletedAt: null,
          status: LeadStatus.CONVERTED_TO_CLIENT,
        },
      }),
      prisma.companyLead.count({
        where: { isBlacklisted: true, deletedAt: null },
      }),
      auth.user.role === "admin"
        ? prisma.companyLead.count({
            where: { deletedAt: { not: null } },
          })
        : Promise.resolve(0),
      prisma.companyLead.groupBy({
        by: ["industryDomain"],
        where: { isBlacklisted: false, deletedAt: null },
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

    const leads = trashOnly
      ? filteredLeads
      : sortByParam === "postedAt"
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
      trashCount,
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

  let body: { leadIds?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password || !(await verifyPassword(password, auth.user.hashedPassword))) {
    return NextResponse.json(
      { error: "Incorrect password. Bulk deletion cancelled." },
      { status: 403 }
    );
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
    const result = await prisma.companyLead.updateMany({
      where: { id: { in: leadIds }, deletedAt: null },
      data: { deletedAt: new Date(), updatedByUserId: auth.user.id },
    });

    await recordActivityLog({
      userId: auth.user.id,
      action: "BULK_LEAD_SOFT_DELETED",
      details: `${auth.user.email} moved ${result.count} lead(s) to Trash.`,
      metadata: { deletedCount: result.count, leadIds: leadIds.slice(0, 100) },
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
