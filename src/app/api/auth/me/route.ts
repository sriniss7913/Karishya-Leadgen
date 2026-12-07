import { NextRequest, NextResponse } from "next/server";
import {
  assertApprovedUser,
  authErrorResponse,
  toPublicUser,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await assertApprovedUser(req);
    return NextResponse.json({ user: toPublicUser(user) });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/auth/me failed:", err);
    return NextResponse.json(
      { error: "Failed to fetch current user." },
      { status: 500 }
    );
  }
}
