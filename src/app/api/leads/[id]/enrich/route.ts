import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enrichCompanyLead, GeminiAgentError } from "@/services/geminiLeadAgent";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const { id } = await context.params;
  let model: string | undefined;
  try {
    const body = (await req.json()) as { model?: string };
    model = body?.model;
  } catch {
    // Optional JSON body
  }

  try {
    const result = await enrichCompanyLead(id, { model });
    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
      },
    });

    return NextResponse.json({ ...result, lead });
  } catch (err) {
    if (err instanceof GeminiAgentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to enrich company lead.",
      },
      { status: 500 }
    );
  }
}
