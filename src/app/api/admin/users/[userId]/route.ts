import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ userId: string }>;
};

export async function DELETE(req: NextRequest, context: RouteContext) {
  try {
    const admin = await requireAdmin(req);
    const { userId } = await context.params;

    if (userId === admin.id) {
      return NextResponse.json(
        { error: "You cannot delete your own account." },
        { status: 400 }
      );
    }

    const target = await prisma.user.findUnique({ where: { id: userId } });
    if (!target) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    await prisma.user.delete({ where: { id: userId } });

    await recordAppLog({
      level: "INFO",
      source: "admin",
      message: `Admin ${admin.email} deleted user account ${target.email}`,
      metadata: { adminId: admin.id, deletedUserId: userId },
    });

    return NextResponse.json({ ok: true, deleted: true, id: userId });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    await recordAppLog({
      level: "ERROR",
      source: "admin",
      message: `DELETE /api/admin/users/[userId] failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
    return NextResponse.json(
      { error: "Failed to delete user." },
      { status: 500 }
    );
  }
}
