import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, hashPassword, requireAdmin } from "@/lib/auth";
import { recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    const admin = await requireAdmin(req);
    const { userId } = await context.params;

    let body: { password?: string; new_password?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const rawPassword =
      typeof body.password === "string"
        ? body.password
        : typeof body.new_password === "string"
        ? body.new_password
        : "";

    if (rawPassword.length < 8) {
      return NextResponse.json(
        { error: "New password must be at least 8 characters." },
        { status: 400 }
      );
    }

    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (!target) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const hashedPassword = await hashPassword(rawPassword);

    await prisma.user.update({
      where: { id: userId },
      data: { hashedPassword },
    });

    await recordAppLog({
      level: "INFO",
      source: "admin",
      message: `Admin ${admin.email} reset password for ${target.email}`,
      metadata: { adminId: admin.id, targetUserId: target.id },
    });

    return NextResponse.json({
      ok: true,
      message: `Password updated for ${target.email}.`,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    await recordAppLog({
      level: "ERROR",
      source: "admin",
      message: `PATCH /api/admin/users/[userId]/reset-password failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
    return NextResponse.json(
      { error: "Failed to reset user password." },
      { status: 500 }
    );
  }
}
