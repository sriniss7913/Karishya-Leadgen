import { NextRequest, NextResponse } from "next/server";
import { SearchRunStatus } from "@prisma/client";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sanitizeSearchRunForUser } from "@/lib/runSanitizer";

export const dynamic = "force-dynamic";

const ACTIVE_STATUSES: SearchRunStatus[] = [
  SearchRunStatus.QUEUED,
  SearchRunStatus.SCRAPING_PORTALS,
  SearchRunStatus.AI_FILTERING,
  SearchRunStatus.ENRICHING_CONTACTS,
];

export async function GET(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const activeRun = await prisma.searchRun.findFirst({
      where: {
        status: { in: ACTIVE_STATUSES },
        createdAt: { gte: twoHoursAgo },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      searchRun: activeRun
        ? sanitizeSearchRunForUser(activeRun, auth.user.role)
        : null,
    });
  } catch (err) {
    console.error("GET /api/search-runs/active failed:", err);
    return NextResponse.json(
      { error: "Failed to check active search runs." },
      { status: 500 }
    );
  }
}
