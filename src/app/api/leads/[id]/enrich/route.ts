import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enrichCompanyViaApollo } from "@/services/apolloEnrichment";
import { guardApprovedUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  try {
    const result = await enrichCompanyViaApollo(id, { force: true });
    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ ...result, lead });
  } catch (err) {
    console.error("POST /api/leads/[id]/enrich failed:", err);
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to enrich company lead via Apollo.",
      },
      { status: 500 }
    );
  }
}
