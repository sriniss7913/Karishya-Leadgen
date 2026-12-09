import { NextRequest, NextResponse } from "next/server";
import { DateFilterType } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";
import { resolveCanonicalDomain } from "@/lib/industryDomains";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const campaigns = await prisma.searchCampaign.findMany({
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ campaigns });
  } catch (err) {
    console.error("GET /api/campaigns failed:", err);
    return NextResponse.json(
      { error: "Failed to load search campaigns." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: {
    name?: string;
    industryDomain?: string;
    targetRoles?: string[];
    locations?: string[];
    portals?: string[];
    dateFilterType?: DateFilterType;
    isActive?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const name = body.name?.trim();
  const industryDomain = resolveCanonicalDomain(body.industryDomain || "IT & Software");
  const rawRoles = Array.isArray(body.targetRoles)
    ? body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
    : [];
  const targetRoles = rawRoles.length > 0 ? rawRoles : [industryDomain];
  const locations = Array.isArray(body.locations)
    ? body.locations.map((l) => String(l).trim()).filter(Boolean)
    : [];
  const portals = Array.isArray(body.portals)
    ? body.portals.map((p) => String(p).trim()).filter(Boolean)
    : ["LinkedIn", "Naukri", "Shine", "Indeed"];

  const dateFilterType =
    body.dateFilterType &&
    Object.values(DateFilterType).includes(body.dateFilterType)
      ? body.dateFilterType
      : DateFilterType.PAST_7D;

  if (!name || locations.length === 0) {
    return NextResponse.json(
      { error: "Campaign name and at least one location are required." },
      { status: 400 }
    );
  }

  try {
    const campaign = await prisma.searchCampaign.create({
      data: {
        name,
        industryDomain,
        targetRoles,
        locations,
        portals,
        dateFilterType,
        isActive: body.isActive ?? true,
      },
    });
    return NextResponse.json({ campaign }, { status: 201 });
  } catch (err) {
    console.error("POST /api/campaigns failed:", err);
    return NextResponse.json(
      { error: "Failed to create campaign." },
      { status: 500 }
    );
  }
}
