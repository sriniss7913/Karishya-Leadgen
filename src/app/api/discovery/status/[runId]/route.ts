import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ runId: string }>;
};

export async function GET(_req: NextRequest, context: RouteContext) {
  const { runId } = await context.params;
  try {
    const searchRun = await prisma.searchRun.findUnique({
      where: { id: runId },
    });

    if (!searchRun) {
      return NextResponse.json(
        { error: "SearchRun not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({ searchRun });
  } catch (err) {
    console.error("GET /api/discovery/status/[runId] failed:", err);
    return NextResponse.json(
      { error: "Failed to fetch search run status." },
      { status: 500 }
    );
  }
}
