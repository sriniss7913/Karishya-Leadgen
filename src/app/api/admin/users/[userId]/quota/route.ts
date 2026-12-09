import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin, toPublicUser } from "@/lib/auth";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const admin = await requireAdmin(req);
    const { userId } = await context.params;

    let body: { daily_api_limit?: number; reset_today?: boolean };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (!target) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const data: Record<string, unknown> = {};
    const changes: string[] = [];

    if (typeof body.daily_api_limit === "number") {
      if (!Number.isFinite(body.daily_api_limit) || body.daily_api_limit < -1) {
        return NextResponse.json(
          { error: "daily_api_limit must be -1 (unlimited) or >= 0." },
          { status: 400 }
        );
      }
      const normalizedLimit =
        body.daily_api_limit < 0 ? -1 : Math.round(body.daily_api_limit);
      data.dailyApiLimit = normalizedLimit;
      changes.push(`daily_api_limit=${normalizedLimit}`);
    }

    if (body.reset_today) {
      data.apiCallsToday = 0;
      data.apiUsageResetDate = new Date();
      changes.push("api_calls_today=0");
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json(
        { error: "Provide daily_api_limit or reset_today=true." },
        { status: 400 }
      );
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data,
    });

    await Promise.all([
      recordAppLog({
        level: "INFO",
        source: "admin",
        message: `Admin ${admin.email} updated quota for ${updated.email}: ${changes.join(", ")}`,
        metadata: { adminId: admin.id, targetUserId: updated.id },
      }),
      recordActivityLog({
        userId: admin.id,
        action: "ADMIN_QUOTA_UPDATED",
        details: `Admin ${admin.email} updated quota for ${updated.email} (${changes.join(", ")}).`,
        metadata: { targetUserId: updated.id },
      }),
    ]);

    return NextResponse.json({ user: toPublicUser(updated) });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("PATCH /api/admin/users/[userId]/quota failed:", err);
    return NextResponse.json(
      { error: "Failed to update user quota." },
      { status: 500 }
    );
  }
}
