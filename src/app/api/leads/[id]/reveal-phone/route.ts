import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { triggerPhoneRevealForDecisionMaker } from "@/services/apolloEnrichment";
import { guardApprovedUser } from "@/lib/auth";
import { recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  let body: { decisionMakerId?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body.decisionMakerId) {
    return NextResponse.json(
      { error: "decisionMakerId is required." },
      { status: 400 }
    );
  }

  const baseAppUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    req.nextUrl.origin ||
    "http://localhost:3000";

  try {
    const result = await triggerPhoneRevealForDecisionMaker(
      body.decisionMakerId,
      baseAppUrl
    );

    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ ...result, lead });
  } catch (err) {
    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `POST /api/leads/${id}/reveal-phone failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
      metadata: {
        userId: auth.user.id,
        leadId: id,
        decisionMakerId: body.decisionMakerId,
      },
    });
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to reveal phone number.",
      },
      { status: 500 }
    );
  }
}
