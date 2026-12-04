import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  GeminiAgentError,
  runDiscoveryAndEnrichmentPipeline,
} from "@/services/geminiLeadAgent";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(_req: NextRequest, context: RouteContext) {
  const { id } = await context.params;

  try {
    const campaign = await prisma.searchCampaign.findUnique({ where: { id } });
    if (!campaign) {
      return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
    }

    const result = await runDiscoveryAndEnrichmentPipeline({
      targetRoles: campaign.targetRoles,
      locations: campaign.locations,
      portals: campaign.portals,
      excludeConsultancies: true,
    });

    const updated = await prisma.searchCampaign.update({
      where: { id: campaign.id },
      data: { lastRunAt: new Date() },
    });

    return NextResponse.json({ campaign: updated, result });
  } catch (err) {
    if (err instanceof GeminiAgentError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "Failed to run campaign.",
      },
      { status: 500 }
    );
  }
}
