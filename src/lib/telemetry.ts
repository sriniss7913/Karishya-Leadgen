import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { AppLogLevel } from "@/types/admin";

export interface RecordAppLogParams {
  level?: AppLogLevel;
  source: string;
  message: string;
  metadata?: Record<string, unknown> | null;
}

export interface RecordApiUsageParams {
  provider:
    | "gemini"
    | "apify"
    | "apollo"
    | "contactout"
    | "signalhire"
    | "hunter"
    | "serper"
    | "getprospect"
    | "dns_mx"
    | "ats_webhook";
  operation: string;
  modelOrActor?: string | null;
  status: "SUCCESS" | "ERROR";
  httpStatus?: number | null;
  tokensSent?: number;
  tokensReceived?: number;
  totalTokens?: number;
  costUsd?: number;
  unitsCount?: number;
  durationMs?: number;
  errorMessage?: string | null;
  searchRunId?: string | null;
  userId?: string | null;
}

export async function recordAppLog(params: RecordAppLogParams): Promise<void> {
  const level = params.level ?? "INFO";
  const prefix = `[${params.source}]`;

  if (level === "ERROR") {
    console.error(prefix, params.message, params.metadata ?? "");
  } else if (level === "WARN") {
    console.warn(prefix, params.message, params.metadata ?? "");
  } else {
    console.log(prefix, params.message);
  }

  try {
    await prisma.appLog.create({
      data: {
        level,
        source: params.source,
        message: params.message,
        metadata: params.metadata
          ? (params.metadata as Prisma.InputJsonValue)
          : undefined,
      },
    });
  } catch (err) {
    console.warn(
      "[Telemetry] Failed to persist AppLog:",
      err instanceof Error ? err.message : err
    );
  }
}

export async function recordApiUsage(
  params: RecordApiUsageParams
): Promise<void> {
  const tokensSent = Math.max(0, Math.round(params.tokensSent ?? 0));
  const tokensReceived = Math.max(0, Math.round(params.tokensReceived ?? 0));
  const totalTokens = Math.max(
    0,
    Math.round(params.totalTokens ?? tokensSent + tokensReceived)
  );

  try {
    await prisma.apiUsageEvent.create({
      data: {
        provider: params.provider,
        operation: params.operation,
        modelOrActor: params.modelOrActor ?? null,
        status: params.status,
        httpStatus: params.httpStatus ?? null,
        tokensSent,
        tokensReceived,
        totalTokens,
        costUsd: Number.isFinite(params.costUsd) ? Number(params.costUsd) : 0,
        unitsCount: Math.max(0, Math.round(params.unitsCount ?? 0)),
        durationMs: Math.max(0, Math.round(params.durationMs ?? 0)),
        errorMessage: params.errorMessage ?? null,
        searchRunId: params.searchRunId ?? null,
        userId: params.userId ?? null,
      },
    });
  } catch (err) {
    console.warn(
      "[Telemetry] Failed to persist ApiUsageEvent:",
      err instanceof Error ? err.message : err
    );
  }
}

export interface RecordActivityLogParams {
  userId?: string | null;
  companyLeadId?: string | null;
  action: string;
  details: string;
  metadata?: Record<string, unknown> | null;
}

export async function recordActivityLog(
  params: RecordActivityLogParams
): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        userId: params.userId ?? null,
        companyLeadId: params.companyLeadId ?? null,
        action: params.action,
        details: params.details,
        metadata: params.metadata
          ? (params.metadata as Prisma.InputJsonValue)
          : undefined,
      },
    });
  } catch (err) {
    console.warn(
      "[Telemetry] Failed to persist ActivityLog:",
      err instanceof Error ? err.message : err
    );
  }
}
