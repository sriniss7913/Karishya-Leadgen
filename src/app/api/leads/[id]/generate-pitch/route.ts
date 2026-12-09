import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";
import { enforceApiQuota, quotaErrorResponse } from "@/lib/quota";
import { generateExplicitLeadPitch } from "@/services/geminiPitch";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  try {
    const existing = await prisma.companyLead.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const quota = await enforceApiQuota(auth.user.id, 1);

    const result = await generateExplicitLeadPitch({
      companyLeadId: id,
      userId: auth.user.id,
      userEmail: auth.user.email,
    });

    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
        createdByUser: { select: { id: true, fullName: true, email: true } },
        updatedByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    return NextResponse.json({
      ...result,
      quota,
      lead,
    });
  } catch (err) {
    const qRes = quotaErrorResponse(err);
    if (qRes) return qRes;

    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Failed to generate AI outreach pitch.",
      },
      { status: 500 }
    );
  }
}
