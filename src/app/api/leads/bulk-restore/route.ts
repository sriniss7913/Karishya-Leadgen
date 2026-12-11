import { NextRequest, NextResponse } from "next/server";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: { leadIds?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const leadIds = Array.isArray(body.leadIds)
    ? Array.from(
        new Set(body.leadIds.map((id) => String(id).trim()).filter(Boolean))
      )
    : [];

  if (leadIds.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one lead ID to restore." },
      { status: 400 }
    );
  }

  try {
    const result = await prisma.companyLead.updateMany({
      where: {
        id: { in: leadIds },
        deletedAt: { not: null },
      },
      data: {
        deletedAt: null,
        updatedByUserId: auth.user.id,
      },
    });

    await Promise.all([
      recordActivityLog({
        userId: auth.user.id,
        action: "BULK_LEAD_RESTORED",
        details: `${auth.user.email} restored ${result.count} lead(s) from Trash.`,
        metadata: { restoredCount: result.count, leadIds: leadIds.slice(0, 100) },
      }),
      recordAppLog({
        level: "INFO",
        source: "leads",
        message: `Restored ${result.count} lead(s) from Trash by ${auth.user.email}.`,
        metadata: { userId: auth.user.id, restoredCount: result.count },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      restoredCount: result.count,
      restoredIds: leadIds,
    });
  } catch (err) {
    console.error("POST /api/leads/bulk-restore failed:", err);
    return NextResponse.json(
      { error: "Failed to restore leads from Trash." },
      { status: 500 }
    );
  }
}
