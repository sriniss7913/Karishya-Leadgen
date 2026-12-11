import { NextRequest, NextResponse } from "next/server";
import { guardAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest) {
  const auth = await guardAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: { leadIds?: unknown; olderThanDays?: unknown } = {};
  try {
    const raw = await req.text();
    if (raw.trim()) {
      body = JSON.parse(raw);
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const leadIds = Array.isArray(body.leadIds)
    ? Array.from(
        new Set(body.leadIds.map((id) => String(id).trim()).filter(Boolean))
      )
    : [];

  const days =
    typeof body.olderThanDays === "number" &&
    Number.isFinite(body.olderThanDays) &&
    body.olderThanDays >= 0
      ? body.olderThanDays
      : 30;

  try {
    const whereClause =
      leadIds.length > 0
        ? {
            id: { in: leadIds },
            deletedAt: { not: null },
          }
        : {
            deletedAt: {
              not: null,
              lt: new Date(Date.now() - days * 24 * 60 * 60 * 1000),
            },
          };

    const result = await prisma.companyLead.deleteMany({
      where: whereClause,
    });

    await Promise.all([
      recordActivityLog({
        userId: auth.user.id,
        action: "TRASH_PURGED",
        details: `${auth.user.email} permanently purged ${result.count} soft-deleted lead(s) from Trash.`,
        metadata: {
          purgedCount: result.count,
          mode: leadIds.length > 0 ? "manual_ids" : `older_than_${days}d`,
        },
      }),
      recordAppLog({
        level: "WARN",
        source: "admin",
        message: `Admin ${auth.user.email} permanently purged ${result.count} lead(s) from Trash.`,
        metadata: { purgedCount: result.count },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      purgedCount: result.count,
    });
  } catch (err) {
    console.error("DELETE /api/leads/trash/purge failed:", err);
    return NextResponse.json(
      { error: "Failed to purge leads from Trash." },
      { status: 500 }
    );
  }
}
