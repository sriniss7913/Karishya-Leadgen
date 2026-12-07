import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin, toPublicUser } from "@/lib/auth";
import { recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const admin = await requireAdmin(req);
    const { userId } = await context.params;

    let body: {
      is_approved?: boolean;
      is_active?: boolean;
      role?: string;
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
    const nextRole =
      body.role === "admin" || body.role === "user" ? body.role : target.role;

    if (
      userId === admin.id &&
      (!nextApproved || !nextActive || nextRole !== "admin")
    ) {
      return NextResponse.json(
        { error: "You cannot revoke or demote your own admin account." },
        { status: 400 }
      );
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        isApproved: nextApproved,
        isActive: nextActive,
        role: nextRole,
      },
    });

    await recordAppLog({
      level: "INFO",
      source: "admin",
      message: `Admin ${admin.email} updated ${updated.email}: approved=${updated.isApproved}, active=${updated.isActive}, role=${updated.role}`,
      metadata: {
        adminId: admin.id,
        targetUserId: updated.id,
      },
    });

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
