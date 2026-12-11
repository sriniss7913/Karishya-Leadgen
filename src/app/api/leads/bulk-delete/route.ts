import { NextRequest, NextResponse } from "next/server";
import { guardApprovedUser, verifyPassword } from "@/lib/auth";
import {
  buildCompanyLeadWhere,
  type LeadFilterParams,
} from "@/lib/leadFilters";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: {
    leadIds?: unknown;
    selectAllFiltered?: boolean;
    filters?: LeadFilterParams;
    password?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password) {
    return NextResponse.json(
      { error: "Incorrect password. Bulk deletion cancelled." },
      { status: 403 }
    );
  }

  const passwordOk = await verifyPassword(password, auth.user.hashedPassword);
  if (!passwordOk) {
    return NextResponse.json(
      { error: "Incorrect password. Bulk deletion cancelled." },
      { status: 403 }
    );
  }

  let targetIds: string[] = [];

  if (body.selectAllFiltered === true) {
    const { where } = buildCompanyLeadWhere({
      ...(body.filters ?? {}),
      trashOnly: false,
    });
    const matched = await prisma.companyLead.findMany({
      where,
      select: { id: true },
    });
    targetIds = matched.map((m) => m.id);
  } else {
    const rawIds = Array.isArray(body.leadIds)
      ? Array.from(
          new Set(body.leadIds.map((id) => String(id).trim()).filter(Boolean))
        )
      : [];

    if (rawIds.length === 0) {
      return NextResponse.json(
        { error: "Provide at least one lead ID to delete." },
        { status: 400 }
      );
    }

    const activeRows = await prisma.companyLead.findMany({
      where: { id: { in: rawIds }, deletedAt: null },
      select: { id: true },
    });
    targetIds = activeRows.map((r) => r.id);
  }

  if (targetIds.length === 0) {
    return NextResponse.json({
      ok: true,
      deletedCount: 0,
      deletedIds: [],
    });
  }

  try {
    const now = new Date();
    const result = await prisma.companyLead.updateMany({
      where: { id: { in: targetIds }, deletedAt: null },
      data: {
        deletedAt: now,
        updatedByUserId: auth.user.id,
      },
    });

    await Promise.all([
      recordActivityLog({
        userId: auth.user.id,
        action: "BULK_LEAD_SOFT_DELETED",
        details: `${auth.user.email} moved ${result.count} lead(s) to Trash.`,
        metadata: {
          deletedCount: result.count,
          deletedIds: targetIds.slice(0, 100),
          selectAllFiltered: Boolean(body.selectAllFiltered),
        },
      }),
      recordAppLog({
        level: "INFO",
        source: "leads",
        message: `Bulk soft-deleted ${result.count} lead(s) by ${auth.user.email}.`,
        metadata: { userId: auth.user.id, deletedCount: result.count },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      deletedCount: result.count,
      deletedIds: targetIds,
    });
  } catch (err) {
    console.error("POST /api/leads/bulk-delete failed:", err);
    return NextResponse.json(
      { error: "Failed to delete selected leads." },
      { status: 500 }
    );
  }
}
