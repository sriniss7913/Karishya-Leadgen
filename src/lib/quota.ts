import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const DEFAULT_DAILY_LIMIT_BY_ROLE: Record<string, number> = {
  admin: -1,
  super_user: 100,
  user: 40,
};

export function isSameUtcDay(a: Date, b: Date): boolean {
  return (
    a.getUTCFullYear() === b.getUTCFullYear() &&
    a.getUTCMonth() === b.getUTCMonth() &&
    a.getUTCDate() === b.getUTCDate()
  );
}

export function getEffectiveApiCallsToday(
  apiCallsToday: number,
  apiUsageResetDate: Date,
  now = new Date()
): number {
  return isSameUtcDay(apiUsageResetDate, now) ? apiCallsToday : 0;
}

export function computeRemainingCredits(
  dailyApiLimit: number,
  effectiveCallsToday: number
): number | null {
  if (dailyApiLimit < 0) return null; // Unlimited (-1)
  return Math.max(0, dailyApiLimit - effectiveCallsToday);
}

export class QuotaExceededError extends Error {
  readonly status = 429;
  readonly dailyLimit: number;
  readonly usedToday: number;
  readonly cost: number;

  constructor(dailyLimit: number, usedToday: number, cost: number) {
    const remaining = Math.max(0, dailyLimit - usedToday);
    super(
      `Daily API credit limit reached (${usedToday}/${dailyLimit} used today, action requires ${cost} credit${
        cost === 1 ? "" : "s"
      }, ${remaining} remaining). Resets at 00:00 UTC or ask Admin to increase your limit.`
    );
    this.name = "QuotaExceededError";
    this.dailyLimit = dailyLimit;
    this.usedToday = usedToday;
    this.cost = cost;
  }
}

export function quotaErrorResponse(err: unknown): NextResponse | null {
  if (err instanceof QuotaExceededError) {
    return NextResponse.json(
      {
        error: err.message,
        code: "DAILY_QUOTA_EXCEEDED",
        daily_api_limit: err.dailyLimit,
        api_calls_today: err.usedToday,
        remaining_credits: Math.max(0, err.dailyLimit - err.usedToday),
        required_cost: err.cost,
      },
      { status: 429 }
    );
  }
  return null;
}

export interface EnforceQuotaResult {
  dailyApiLimit: number;
  apiCallsToday: number;
  remainingCredits: number | null;
}

/**
 * Atomically checks and deducts `cost` from the user's daily API credit cap.
 * Automatically resets `api_calls_today` when the UTC date rolls over.
 * Admin (`daily_api_limit = -1`) is never blocked.
 */
export async function enforceApiQuota(
  userId: string,
  cost = 1
): Promise<EnforceQuotaResult> {
  const safeCost = Math.max(1, Math.round(cost));
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        role: true,
        dailyApiLimit: true,
        apiCallsToday: true,
        apiUsageResetDate: true,
      },
    });

    if (!user) {
      throw new Error(`User not found for quota check: ${userId}`);
    }

    const sameDay = isSameUtcDay(user.apiUsageResetDate, now);
    const effectiveUsed = sameDay ? user.apiCallsToday : 0;
    const limit = user.dailyApiLimit;

    // Unlimited (-1) for admin
    if (limit < 0 || user.role === "admin") {
      const nextUsed = effectiveUsed + safeCost;
      await tx.user.update({
        where: { id: user.id },
        data: {
          apiCallsToday: nextUsed,
          ...(sameDay ? {} : { apiUsageResetDate: now }),
        },
      });
      return {
        dailyApiLimit: limit,
        apiCallsToday: nextUsed,
        remainingCredits: null,
      };
    }

    if (effectiveUsed + safeCost > limit) {
      if (!sameDay) {
        await tx.user.update({
          where: { id: user.id },
          data: {
            apiCallsToday: 0,
            apiUsageResetDate: now,
          },
        });
      }
      throw new QuotaExceededError(limit, effectiveUsed, safeCost);
    }

    const nextUsed = effectiveUsed + safeCost;
    await tx.user.update({
      where: { id: user.id },
      data: {
        apiCallsToday: nextUsed,
        ...(sameDay ? {} : { apiUsageResetDate: now }),
      },
    });

    return {
      dailyApiLimit: limit,
      apiCallsToday: nextUsed,
      remainingCredits: Math.max(0, limit - nextUsed),
    };
  });
}
