import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";
import { resolveCanonicalDomain } from "@/lib/industryDomains";
import { recordActivityLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  try {
    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
        outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
        createdByUser: { select: { id: true, fullName: true, email: true } },
        updatedByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    if (!lead || lead.deletedAt) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }
    return NextResponse.json({ lead });
  } catch (err) {
    console.error("GET /api/leads/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to fetch lead." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  let body: {
    status?: string;
    outreachPitch?: string;
    isBlacklisted?: boolean;
    isConsultancy?: boolean;
    industryDomain?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const data: Record<string, unknown> = {
    updatedByUserId: auth.user.id,
  };
  const changes: string[] = [];

  if (body.status !== undefined) {
    if (!Object.values(LeadStatus).includes(body.status as LeadStatus)) {
      return NextResponse.json({ error: "Invalid status value." }, { status: 400 });
    }
    data.status = body.status as LeadStatus;
    changes.push(`status -> ${body.status}`);
  }

  if (body.outreachPitch !== undefined) {
    data.outreachPitch = String(body.outreachPitch);
    changes.push("updated outreach pitch");
  }

  if (body.isBlacklisted !== undefined) {
    data.isBlacklisted = Boolean(body.isBlacklisted);
    changes.push(`blacklisted=${Boolean(body.isBlacklisted)}`);
  }

  if (body.isConsultancy !== undefined) {
    data.isConsultancy = Boolean(body.isConsultancy);
  }

  if (body.industryDomain !== undefined) {
    const resolved = resolveCanonicalDomain(body.industryDomain);
    data.industryDomain = resolved;
    changes.push(`domain -> ${resolved}`);
  }

  try {
    const updated = await prisma.companyLead.update({
      where: { id },
      data,
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
        outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
        createdByUser: { select: { id: true, fullName: true, email: true } },
        updatedByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    await recordActivityLog({
      userId: auth.user.id,
      companyLeadId: updated.id,
      action:
        body.isBlacklisted === true
          ? "LEAD_BLACKLISTED"
          : body.status !== undefined
          ? "LEAD_STATUS_CHANGED"
          : "LEAD_UPDATED",
      details: `${auth.user.email} updated ${updated.companyName}: ${
        changes.join(", ") || "lead details"
      }`,
      metadata: { changes, userId: auth.user.id },
    });

    return NextResponse.json({ lead: updated });
  } catch (err) {
    console.error("PATCH /api/leads/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to update lead." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  try {
    const existing = await prisma.companyLead.findUnique({
      where: { id },
      select: { id: true, companyName: true, deletedAt: true },
    });

    if (!existing || existing.deletedAt) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    await prisma.companyLead.update({
      where: { id },
      data: { deletedAt: new Date(), updatedByUserId: auth.user.id },
    });

    await recordActivityLog({
      userId: auth.user.id,
      action: "LEAD_SOFT_DELETED",
      details: `${auth.user.email} moved lead ${existing.companyName} to Trash.`,
      metadata: { deletedLeadId: id, companyName: existing.companyName },
    });

    return NextResponse.json({ ok: true, deletedId: id });
  } catch (err) {
    console.error("DELETE /api/leads/[id] failed:", err);
    return NextResponse.json(
      { error: "Failed to delete lead." },
      { status: 500 }
    );
  }
}
