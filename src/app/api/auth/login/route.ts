import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  getInitialAdminEmail,
  normalizeEmail,
  setAuthCookie,
  toPublicUser,
  verifyPassword,
} from "@/lib/auth";
import { signAccessToken } from "@/lib/jwt";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let body: { email?: string; password?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json(
      { error: "Email and password are required." },
      { status: 400 }
    );
  }

  try {
    let user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const valid = await verifyPassword(password, user.hashedPassword);
    if (!valid) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const initialAdminEmail = getInitialAdminEmail();
    if (
      initialAdminEmail &&
      user.email === initialAdminEmail &&
      (user.role !== "admin" || !user.isApproved || !user.isActive)
    ) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { role: "admin", isApproved: true, isActive: true },
      });
    }

    if (!user.isApproved || !user.isActive) {
      return NextResponse.json(
        { error: "Account pending admin approval" },
        { status: 403 }
      );
    }

    const token = await signAccessToken({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    const response = NextResponse.json({
      access_token: token,
      token_type: "bearer",
      user: toPublicUser(user),
    });

    setAuthCookie(response, token, req);
    return response;
  } catch (err) {
    console.error("POST /api/auth/login failed:", err);
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2021"
    ) {
      return NextResponse.json(
        { error: "Database User table is missing. Run Prisma migrations." },
        { status: 500 }
      );
    }
    return NextResponse.json(
      { error: "Failed to authenticate user." },
      { status: 500 }
    );
  }
}
