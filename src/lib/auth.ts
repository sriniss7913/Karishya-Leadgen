import bcrypt from "bcryptjs";
import { NextRequest, NextResponse } from "next/server";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  AUTH_COOKIE_NAME,
  extractBearerToken,
  getAccessTokenExpireMinutes,
  verifyAccessToken,
} from "@/lib/jwt";
import type { PublicUserDTO, UserRole } from "@/types/auth";
import {
  computeRemainingCredits,
  getEffectiveApiCallsToday,
} from "@/lib/quota";

const BCRYPT_ROUNDS = 12;

export class AuthError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = "AuthError";
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function getInitialAdminEmail(): string | null {
  const raw = process.env.INITIAL_ADMIN_EMAIL?.trim();
  return raw ? raw.toLowerCase() : null;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return bcrypt.hash(plainPassword, BCRYPT_ROUNDS);
}

export async function verifyPassword(
  plainPassword: string,
  hashedPassword: string
): Promise<boolean> {
  return bcrypt.compare(plainPassword, hashedPassword);
}

export function normalizeRole(role?: string | null): UserRole {
  if (role === "admin" || role === "super_user") return role;
  return "user";
}

export function toPublicUser(user: User): PublicUserDTO {
  const effectiveUsed = getEffectiveApiCallsToday(
    user.apiCallsToday,
    user.apiUsageResetDate
  );
  return {
    id: user.id,
    email: user.email,
    full_name: user.fullName,
    role: normalizeRole(user.role),
    is_approved: user.isApproved,
    is_active: user.isActive,
    daily_api_limit: user.dailyApiLimit,
    api_calls_today: effectiveUsed,
    remaining_credits: computeRemainingCredits(user.dailyApiLimit, effectiveUsed),
    api_usage_reset_date: user.apiUsageResetDate.toISOString(),
    created_at: user.createdAt.toISOString(),
  };
}

/**
 * Ensures any existing account matching INITIAL_ADMIN_EMAIL is promoted to
 * an approved, active admin on application startup.
 */
export async function ensureInitialAdmin(): Promise<void> {
  const initialAdminEmail = getInitialAdminEmail();
  if (!initialAdminEmail) return;

  const existing = await prisma.user.findUnique({
    where: { email: initialAdminEmail },
  });

  if (
    existing &&
    (existing.role !== "admin" ||
      !existing.isApproved ||
      !existing.isActive ||
      existing.dailyApiLimit !== -1)
  ) {
    await prisma.user.update({
      where: { id: existing.id },
      data: {
        role: "admin",
        isApproved: true,
        isActive: true,
        dailyApiLimit: -1,
      },
    });
    console.log(`[Auth] Promoted INITIAL_ADMIN_EMAIL (${initialAdminEmail}) to approved admin.`);
  }
}

export function getTokenFromRequest(req: NextRequest): string | null {
  const bearer = extractBearerToken(req.headers.get("authorization"));
  if (bearer) return bearer;
  return req.cookies.get(AUTH_COOKIE_NAME)?.value?.trim() || null;
}

/**
 * Verifies a valid JWT AND confirms against PostgreSQL on every request that
 * the user exists and has both isApproved === true and isActive === true.
 */
export async function assertApprovedUser(req: NextRequest): Promise<User> {
  const token = getTokenFromRequest(req);
  if (!token) {
    throw new AuthError(401, "Authentication required.");
  }

  const payload = await verifyAccessToken(token);
  if (!payload) {
    throw new AuthError(401, "Invalid or expired authentication token.");
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
  });

  if (!user) {
    throw new AuthError(401, "User account no longer exists.");
  }

  if (!user.isApproved || !user.isActive) {
    throw new AuthError(403, "Account pending admin approval");
  }

  return user;
}

export async function requireAdmin(req: NextRequest): Promise<User> {
  const user = await assertApprovedUser(req);
  const initialAdmin = getInitialAdminEmail();
  const isAllowedSingleAdmin =
    user.role === "admin" &&
    (!initialAdmin || user.email.toLowerCase() === initialAdmin);

  if (!isAllowedSingleAdmin) {
    throw new AuthError(403, "Single-Admin access required.");
  }
  return user;
}

export function authErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  return null;
}

function isHttpsRequest(req: NextRequest): boolean {
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) {
    return forwardedProto.split(",")[0].trim().toLowerCase() === "https";
  }
  return req.nextUrl.protocol === "https:";
}

export function setAuthCookie(
  res: NextResponse,
  token: string,
  req: NextRequest
): void {
  const maxAgeSeconds = getAccessTokenExpireMinutes() * 60;
  res.cookies.set(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: maxAgeSeconds,
    secure: isHttpsRequest(req),
  });
}

export function clearAuthCookie(res: NextResponse, req: NextRequest): void {
  res.cookies.set(AUTH_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure: isHttpsRequest(req),
  });
}

export async function guardApprovedUser(
  req: NextRequest
): Promise<
  | { user: User; errorResponse: null }
  | { user: null; errorResponse: NextResponse }
> {
  try {
    const user = await assertApprovedUser(req);
    return { user, errorResponse: null };
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) {
      return { user: null, errorResponse: authRes };
    }
    console.error("[Auth] guardApprovedUser failed:", err);
    return {
      user: null,
      errorResponse: NextResponse.json(
        { error: "Authentication check failed." },
        { status: 500 }
      ),
    };
  }
}

export async function guardAdmin(
  req: NextRequest
): Promise<
  | { user: User; errorResponse: null }
  | { user: null; errorResponse: NextResponse }
> {
  try {
    const user = await requireAdmin(req);
    return { user, errorResponse: null };
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) {
      return { user: null, errorResponse: authRes };
    }
    console.error("[Auth] guardAdmin failed:", err);
    return {
      user: null,
      errorResponse: NextResponse.json(
        { error: "Admin authentication check failed." },
        { status: 500 }
      ),
    };
  }
}
