import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  let body: {
    name?: string;
    targetRoles?: string[];
    locations?: string[];
    portals?: string[];
    isActive?: boolean;
  };

  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (body.name !== undefined) data.name = body.name.trim();
  if (body.targetRoles !== undefined) data.targetRoles = body.targetRoles;
  if (body.locations !== undefined) data.locations = body.locations;
  if (body.portals !== undefined) data.portals = body.portals;
  if (body.isActive !== undefined) data.isActive = Boolean(body.isActive);

  try {
    const campaign = await prisma.searchCampaign.update({
      where: { id },
      data,
    });
    return NextResponse.json({ campaign });
  } catch (err) {
    console.error("PATCH /api/campaigns/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to update campaign." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  try {
    await prisma.searchCampaign.delete({ where: { id } });
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("DELETE /api/campaigns/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to delete campaign." },
      { status: 500 }
    );
  }
}
