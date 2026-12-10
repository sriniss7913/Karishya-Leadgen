import { NextRequest, NextResponse } from "next/server";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sanitizeSearchRunForUser } from "@/lib/runSanitizer";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  try {
    const searchRun = await prisma.searchRun.findUnique({
      where: { id },
    });

    if (!searchRun) {
      return NextResponse.json(
        { error: "SearchRun not found." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      searchRun: sanitizeSearchRunForUser(searchRun, auth.user.role),
    });
  } catch (err) {
    console.error("GET /api/search-runs/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to fetch search run." },
      { status: 500 }
    );
  }
}
