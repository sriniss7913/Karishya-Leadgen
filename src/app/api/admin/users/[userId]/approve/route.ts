import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  authErrorResponse,
  getInitialAdminEmail,
  requireAdmin,
  toPublicUser,
} from "@/lib/auth";
import { DEFAULT_DAILY_LIMIT_BY_ROLE } from "@/lib/quota";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

const VALID_ROLES = new Set(["admin", "super_user", "user"]);

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const admin = await requireAdmin(req);
    const { userId } = await context.params;

    let body: {
      is_approved?: boolean;
      is_active?: boolean;
      role?: string;
      daily_api_limit?: number;
    } = {};
    try {
      const text = await req.text();
      if (text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (!target) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const nextApproved =
      body.is_approved !== undefined ? Boolean(body.is_approved) : true;
    const nextActive =
      body.is_active !== undefined
        ? Boolean(body.is_active)
        : nextApproved
        ? true
        : target.isActive;

    let nextRole = target.role;
    if (body.role !== undefined) {
      if (!VALID_ROLES.has(body.role)) {
        return NextResponse.json(
          { error: "Invalid role. Allowed: user, super_user." },
          { status: 400 }
        );
      }
      if (body.role === "admin" && target.id !== admin.id) {
        const initialAdmin = getInitialAdminEmail();
        if (!initialAdmin || target.email.toLowerCase() !== initialAdmin) {
          return NextResponse.json(
            {
              error:
                "Single-Admin policy: only the primary admin account can hold the admin role.",
            },
            { status: 400 }
          );
        }
      }
      nextRole = body.role;
    }

    if (
      userId === admin.id &&
      (!nextApproved || !nextActive || nextRole !== "admin")
    ) {
      return NextResponse.json(
        { error: "You cannot revoke or demote your own admin account." },
        { status: 400 }
      );
    }

    let nextDailyLimit = target.dailyApiLimit;
    if (typeof body.daily_api_limit === "number" && Number.isFinite(body.daily_api_limit)) {
      nextDailyLimit =
        body.daily_api_limit < 0 ? -1 : Math.round(body.daily_api_limit);
    } else if (nextRole !== target.role) {
      // Automatically adjust default daily cap when role changes
      const prevRoleDefault = DEFAULT_DAILY_LIMIT_BY_ROLE[target.role] ?? 40;
      if (target.dailyApiLimit === prevRoleDefault) {
        nextDailyLimit = DEFAULT_DAILY_LIMIT_BY_ROLE[nextRole] ?? 40;
      }
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        isApproved: nextApproved,
        isActive: nextActive,
        role: nextRole,
        dailyApiLimit: nextDailyLimit,
      },
    });

    await Promise.all([
      recordAppLog({
        level: "INFO",
        source: "admin",
        message: `Admin ${admin.email} updated ${updated.email}: approved=${updated.isApproved}, active=${updated.isActive}, role=${updated.role}, dailyLimit=${updated.dailyApiLimit}`,
        metadata: {
          adminId: admin.id,
          targetUserId: updated.id,
        },
      }),
      recordActivityLog({
        userId: admin.id,
        action: "ADMIN_USER_UPDATED",
        details: `Admin ${admin.email} set ${updated.email} role=${updated.role}, approved=${updated.isApproved}, daily_api_limit=${updated.dailyApiLimit}.`,
        metadata: { targetUserId: updated.id },
      }),
    ]);

    return NextResponse.json({ user: toPublicUser(updated) });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    await recordAppLog({
      level: "ERROR",
      source: "admin",
      message: `PATCH /api/admin/users/[userId]/approve failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
    return NextResponse.json(
      { error: "Failed to update user approval status." },
      { status: 500 }
    );
  }
}
