import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, hashPassword, requireAdmin } from "@/lib/auth";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

export async function PATCH(req: NextRequest, context: RouteContext) {
  try {
    await requireAdmin(req);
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

    return NextResponse.json({
      ok: true,
      message: `Password updated for ${target.email}.`,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("PATCH /api/admin/users/[userId]/reset-password failed:", err);
    return NextResponse.json(
      { error: "Failed to reset user password." },
      { status: 500 }
    );
  }
}
