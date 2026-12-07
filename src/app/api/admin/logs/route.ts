import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

const VALID_LEVELS = new Set(["INFO", "WARN", "ERROR"]);

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);

    const sp = req.nextUrl.searchParams;
    const levelParam = sp.get("level")?.toUpperCase();
    const sourceParam = sp.get("source")?.trim();
    const searchParam = sp.get("search")?.trim();
    const limitRaw = Number.parseInt(sp.get("limit") || "100", 10);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(500, Math.max(10, limitRaw))
      : 100;

    const where: Prisma.AppLogWhereInput = {};

    if (levelParam && levelParam !== "ALL" && VALID_LEVELS.has(levelParam)) {
      where.level = levelParam;
    }

    if (sourceParam && sourceParam !== "ALL") {
      where.source = sourceParam;
    }

    if (searchParam) {
      where.OR = [
        { message: { contains: searchParam, mode: "insensitive" } },
        { source: { contains: searchParam, mode: "insensitive" } },
      ];
    }

    const [logs, total, errorCount, warnCount, infoCount, distinctSources] =
      await Promise.all([
        prisma.appLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: limit,
        }),
        prisma.appLog.count(),
        prisma.appLog.count({ where: { level: "ERROR" } }),
        prisma.appLog.count({ where: { level: "WARN" } }),
        prisma.appLog.count({ where: { level: "INFO" } }),
        prisma.appLog.findMany({
          distinct: ["source"],
          select: { source: true },
          orderBy: { source: "asc" },
        }),
      ]);

    return NextResponse.json({
      logs: logs.map((l) => ({
        id: l.id,
        level: l.level,
        source: l.source,
        message: l.message,
        metadata: l.metadata,
        created_at: l.createdAt.toISOString(),
      })),
      counts: {
        total,
        error: errorCount,
        warn: warnCount,
        info: infoCount,
      },
      sources: distinctSources.map((s) => s.source),
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/admin/logs failed:", err);
    return NextResponse.json(
      { error: "Failed to load application logs." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);
    const levelParam = req.nextUrl.searchParams.get("level")?.toUpperCase();

    const where: Prisma.AppLogWhereInput = {};
    if (levelParam && levelParam !== "ALL" && VALID_LEVELS.has(levelParam)) {
      where.level = levelParam;
    }

    const deleted = await prisma.appLog.deleteMany({ where });

    await recordAppLog({
      level: "INFO",
      source: "admin",
      message: `Admin ${admin.email} cleared ${deleted.count} log entries (filter=${levelParam || "ALL"}).`,
      metadata: { adminId: admin.id, deletedCount: deleted.count },
    });

    return NextResponse.json({ ok: true, deletedCount: deleted.count });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("DELETE /api/admin/logs failed:", err);
    return NextResponse.json(
      { error: "Failed to clear application logs." },
      { status: 500 }
    );
  }
}
