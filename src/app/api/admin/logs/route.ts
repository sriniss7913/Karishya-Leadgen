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
    const userIdParam = sp.get("userId")?.trim();
    const startDateParam = sp.get("startDate")?.trim();
    const endDateParam = sp.get("endDate")?.trim();
    const limitRaw = Number.parseInt(sp.get("limit") || "100", 10);
    const limit = Number.isFinite(limitRaw)
      ? Math.min(500, Math.max(10, limitRaw))
      : 100;

    let createdAtRange: Prisma.DateTimeFilter | undefined;
    if (startDateParam || endDateParam) {
      createdAtRange = {};
      if (startDateParam) {
        const start = new Date(startDateParam);
        if (!Number.isNaN(start.getTime())) {
          start.setHours(0, 0, 0, 0);
          createdAtRange.gte = start;
        }
      }
      if (endDateParam) {
        const end = new Date(endDateParam);
        if (!Number.isNaN(end.getTime())) {
          end.setHours(23, 59, 59, 999);
          createdAtRange.lte = end;
        }
      }
    }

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
    if (createdAtRange) {
      where.createdAt = createdAtRange;
    }

    const activityWhere: Prisma.ActivityLogWhereInput = {};
    if (userIdParam && userIdParam !== "ALL") {
      activityWhere.userId = userIdParam;
    }
    if (createdAtRange) {
      activityWhere.createdAt = createdAtRange;
    }
    if (searchParam) {
      activityWhere.OR = [
        { action: { contains: searchParam, mode: "insensitive" } },
        { details: { contains: searchParam, mode: "insensitive" } },
      ];
    }

    const apiUsageWhere: Prisma.ApiUsageEventWhereInput = {};
    if (userIdParam && userIdParam !== "ALL") {
      apiUsageWhere.userId = userIdParam;
    }
    if (createdAtRange) {
      apiUsageWhere.createdAt = createdAtRange;
    }

    const [
      logs,
      total,
      errorCount,
      warnCount,
      infoCount,
      distinctSources,
      activityLogs,
      apiUsageLogs,
      users,
    ] = await Promise.all([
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
      prisma.activityLog.findMany({
        where: activityWhere,
        include: {
          user: { select: { id: true, email: true, fullName: true, role: true } },
          companyLead: { select: { id: true, companyName: true, industryDomain: true } },
        },
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      prisma.apiUsageEvent.findMany({
        where: apiUsageWhere,
        orderBy: { createdAt: "desc" },
        take: limit,
      }),
      prisma.user.findMany({
        select: { id: true, email: true, fullName: true, role: true },
        orderBy: { email: "asc" },
      }),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));

    return NextResponse.json({
      logs: logs.map((l) => ({
        id: l.id,
        level: l.level,
        source: l.source,
        message: l.message,
        metadata: l.metadata,
        created_at: l.createdAt.toISOString(),
      })),
      activityLogs: activityLogs.map((a) => ({
        id: a.id,
        action: a.action,
        details: a.details,
        metadata: a.metadata,
        user: a.user
          ? {
              id: a.user.id,
              email: a.user.email,
              full_name: a.user.fullName,
              role: a.user.role,
            }
          : null,
        companyLead: a.companyLead
          ? {
              id: a.companyLead.id,
              companyName: a.companyLead.companyName,
              industryDomain: a.companyLead.industryDomain,
            }
          : null,
        created_at: a.createdAt.toISOString(),
      })),
      apiUsageLogs: apiUsageLogs.map((e) => {
        const u = e.userId ? userMap.get(e.userId) : undefined;
        return {
          id: e.id,
          provider: e.provider,
          operation: e.operation,
          model_or_actor: e.modelOrActor,
          status: e.status,
          total_tokens: e.totalTokens,
          cost_usd: e.costUsd,
          duration_ms: e.durationMs,
          error_message: e.errorMessage,
          user_email: u?.email ?? null,
          created_at: e.createdAt.toISOString(),
        };
      }),
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        full_name: u.fullName,
        role: u.role,
      })),
      counts: {
        total,
        error: errorCount,
        warn: warnCount,
        info: infoCount,
        activityTotal: activityLogs.length,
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
