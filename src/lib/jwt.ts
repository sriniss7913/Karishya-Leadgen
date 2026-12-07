import { SignJWT, jwtVerify } from "jose";

export const AUTH_COOKIE_NAME = "karishya_access_token";

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: string;
}

let warnedAboutDefaultSecret = false;

function getSecretKeyBytes(): Uint8Array {
  const configured = process.env.SECRET_KEY?.trim();
  if (configured && configured !== "change-me-to-a-long-random-secret-key") {
    return new TextEncoder().encode(configured);
  }

  if (process.env.NODE_ENV === "production" && !warnedAboutDefaultSecret) {
    warnedAboutDefaultSecret = true;
    console.warn(
      "[Auth] WARNING: SECRET_KEY is not set (or still uses the example placeholder). Using a fallback key derived from environment configuration — set a strong SECRET_KEY in your environment variables."
    );
  }

  const fallbackSeed =
    process.env.DATABASE_URL?.trim() ||
    configured ||
    "karishya-dev-only-insecure-secret-key";
  return new TextEncoder().encode(`karishya-jwt::${fallbackSeed}`);
}

export function getAccessTokenExpireMinutes(): number {
  const raw = process.env.ACCESS_TOKEN_EXPIRE_MINUTES?.trim();
  const parsed = raw ? Number.parseInt(raw, 10) : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 1440; // 24 hours default
  }
  return parsed;
}

export async function signAccessToken(payload: AccessTokenPayload): Promise<string> {
  const expireMinutes = getAccessTokenExpireMinutes();
  return new SignJWT({
    email: payload.email,
    role: payload.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.sub)
    .setIssuedAt()
    .setExpirationTime(`${expireMinutes}m`)
    .sign(getSecretKeyBytes());
}

export async function verifyAccessToken(
  token: string
): Promise<AccessTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getSecretKeyBytes(), {
      algorithms: ["HS256"],
    });
    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      typeof payload.role !== "string"
    ) {
      return null;
    }
    return {
      sub: payload.sub,
      email: payload.email,
      role: payload.role,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) return null;
  const match = authorizationHeader.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}
