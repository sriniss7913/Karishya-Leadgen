import { NextRequest, NextResponse } from "next/server";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminRole, sanitizeSearchRunForUser } from "@/lib/runSanitizer";

export async function GET(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const isAdmin = isAdminRole(auth.user.role);

  try {
    const { searchParams } = new URL(req.url);
    const limitParam = Number(searchParams.get("limit") || "20");
    const limit = Number.isFinite(limitParam)
      ? Math.min(Math.max(limitParam, 1), 50)
      : 20;

    const runs = await prisma.searchRun.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
      select: {
        id: true,
        industryDomain: true,
        targetRoles: true,
        locations: true,
        portals: true,
        dateFilterType: true,
        status: true,
        progressPercent: true,
        currentStage: true,
        statusMessage: true,
        jobsFound: true,
        consultanciesFiltered: true,
        companiesUpserted: true,
        companiesEnriched: true,
        warnings: true,
        s3ArchiveKey: true,
        errorMessage: true,
        createdAt: true,
        completedAt: true,
        runLogs: true,
      },
    });

    const runIds = runs.map((r) => r.id);
    const costRows =
      isAdmin && runIds.length > 0
        ? await prisma.apiUsageEvent.groupBy({
            by: ["searchRunId"],
            where: { searchRunId: { in: runIds } },
            _sum: { costUsd: true, totalTokens: true },
          })
        : [];

    const costMap = new Map(
      costRows
        .filter((row) => row.searchRunId)
        .map((row) => [
          row.searchRunId as string,
          {
            costUsd: row._sum.costUsd ?? 0,
            totalTokens: row._sum.totalTokens ?? 0,
          },
        ])
    );

    const formatted = runs.map(({ runLogs, ...rest }) => {
      const sanitized = sanitizeSearchRunForUser(rest, auth.user.role);
      if (!isAdmin) {
        return {
          ...sanitized,
          logCount: 0,
          totalCostUsd: 0,
          totalTokens: 0,
        };
      }
      const logsArr = Array.isArray(runLogs) ? runLogs : [];
      const cost = costMap.get(rest.id);
      return {
        ...sanitized,
        logCount: logsArr.length,
        totalCostUsd: cost?.costUsd ?? 0,
        totalTokens: cost?.totalTokens ?? 0,
      };
    });

    return NextResponse.json({ runs: formatted });
  } catch (err) {
    console.error("[API] GET /api/search-runs failed:", err);
    return NextResponse.json(
      { error: "Failed to load search runs history." },
      { status: 500 }
    );
  }
}
