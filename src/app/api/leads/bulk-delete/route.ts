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
        new Set(
          body.leadIds
            .map((id) => String(id).trim())
            .filter(Boolean)
        )
      )
    : [];

  if (leadIds.length === 0) {
    return NextResponse.json(
      { error: "Provide at least one lead ID to delete." },
      { status: 400 }
    );
  }

  try {
    const result = await prisma.companyLead.deleteMany({
      where: { id: { in: leadIds } },
    });

    await Promise.all([
      recordActivityLog({
        userId: auth.user.id,
        action: "BULK_LEAD_DELETED",
        details: `${auth.user.email} deleted ${result.count} lead(s) via bulk delete.`,
        metadata: { deletedCount: result.count, leadIds },
      }),
      recordAppLog({
        level: "INFO",
        source: "leads",
        message: `Bulk deleted ${result.count} lead(s) by ${auth.user.email}.`,
        metadata: { userId: auth.user.id, deletedCount: result.count },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      deletedCount: result.count,
      deletedIds: leadIds,
    });
  } catch (err) {
    console.error("POST /api/leads/bulk-delete failed:", err);
    return NextResponse.json(
      { error: "Failed to delete selected leads." },
      { status: 500 }
    );
  }
}
