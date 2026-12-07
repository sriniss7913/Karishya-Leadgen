import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  getInitialAdminEmail,
  hashPassword,
  normalizeEmail,
  toPublicUser,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  let body: {
    email?: string;
    full_name?: string;
    fullName?: string;
    password?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const email = typeof body.email === "string" ? normalizeEmail(body.email) : "";
  const fullName =
    typeof body.full_name === "string"
      ? body.full_name.trim()
      : typeof body.fullName === "string"
      ? body.fullName.trim()
      : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !EMAIL_RE.test(email)) {
    return NextResponse.json(
      { error: "Please enter a valid email address." },
      { status: 400 }
    );
  }

  if (fullName.length < 2) {
    return NextResponse.json(
      { error: "Full name must be at least 2 characters." },
      { status: 400 }
    );
  }

  if (password.length < 8) {
    return NextResponse.json(
      { error: "Password must be at least 8 characters." },
      { status: 400 }
    );
  }

  try {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    const initialAdminEmail = getInitialAdminEmail();
    const isInitialAdmin = Boolean(
      initialAdminEmail && email === initialAdminEmail
    );

    const hashedPassword = await hashPassword(password);

    const created = await prisma.user.create({
      data: {
        email,
        fullName,
        hashedPassword,
        role: isInitialAdmin ? "admin" : "user",
        isApproved: isInitialAdmin,
        isActive: true,
      },
    });

    return NextResponse.json(
      {
        status: isInitialAdmin ? "approved" : "pending_approval",
        message: isInitialAdmin
          ? "Initial admin account created and approved. You can now sign in."
          : "Account created and awaiting admin approval before sign-in.",
        user: toPublicUser(created),
      },
      { status: 201 }
    );
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }
    console.error("POST /api/auth/register failed:", err);
    return NextResponse.json(
      { error: "Failed to register account." },
      { status: 500 }
    );
  }
}
