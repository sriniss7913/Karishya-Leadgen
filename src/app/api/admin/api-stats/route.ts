import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getProviderApiKeys } from "@/lib/settings";
import type {
  ApiOperationBreakdownDTO,
  ApiProviderSummaryDTO,
} from "@/types/admin";

export const dynamic = "force-dynamic";

type RangeKey = "24h" | "7d" | "30d" | "all";

const PROVIDER_META: Record<string, { label: string; isConfigured: () => boolean }> = {
  gemini: {
    label: "Google Gemini AI",
    isConfigured: () => {
      const k = process.env.GEMINI_API_KEY?.trim();
      return Boolean(k && k !== "your-gemini-api-key-here");
    },
  },
  apify: {
    label: "Apify Scrapers",
    isConfigured: () => Boolean(process.env.APIFY_API_TOKEN?.trim()),
  },
  apollo: {
    label: "Apollo.io Enrichment",
    isConfigured: () => Boolean(process.env.APOLLO_API_KEY?.trim()),
  },
  getprospect: {
    label: "GetProspect Enrichment",
    isConfigured: () => Boolean(process.env.GETPROSPECT_API_KEY?.trim()),
  },
  hunter: {
    label: "Hunter.io Enrichment",
    isConfigured: () => Boolean(process.env.HUNTER_API_KEY?.trim()),
  },
  serper: {
    label: "Serper.dev Search",
    isConfigured: () => Boolean(process.env.SERPER_API_KEY?.trim()),
  },
  contactout: {
    label: "ContactOut Enrichment",
    isConfigured: () => Boolean(process.env.CONTACTOUT_API_KEY?.trim()),
  },
  signalhire: {
    label: "SignalHire Enrichment",
    isConfigured: () => Boolean(process.env.SIGNALHIRE_API_KEY?.trim()),
  },
  dns_mx: {
    label: "DNS MX Verification",
    isConfigured: () => true,
  },
  ats_webhook: {
    label: "ATS Export Webhook",
    isConfigured: () => Boolean(process.env.ATS_WEBHOOK_URL?.trim()),
  },
};

function resolveRangeStart(range: RangeKey): Date | null {
  const now = Date.now();
  switch (range) {
    case "24h":
      return new Date(now - 24 * 60 * 60 * 1000);
    case "7d":
      return new Date(now - 7 * 24 * 60 * 60 * 1000);
    case "30d":
      return new Date(now - 30 * 24 * 60 * 60 * 1000);
    case "all":
      return null;
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);

    const rawRange = req.nextUrl.searchParams.get("range") || "7d";
    const range: RangeKey =
      rawRange === "24h" ||
      rawRange === "7d" ||
      rawRange === "30d" ||
      rawRange === "all"
        ? rawRange
        : "7d";

    const start = resolveRangeStart(range);
    const where: Prisma.ApiUsageEventWhereInput = start
      ? { createdAt: { gte: start } }
      : {};

    const [events, providerKeys] = await Promise.all([
      prisma.apiUsageEvent.findMany({
        where,
        orderBy: { createdAt: "desc" },
      }),
      getProviderApiKeys(),
    ]);

    let totalCalls = 0;
    let successCalls = 0;
    let errorCalls = 0;
    let tokensSent = 0;
    let tokensReceived = 0;
    let totalTokens = 0;
    let costUsd = 0;
    let totalDurationMs = 0;

    const providerMap = new Map<
      string,
      {
        totalCalls: number;
        successCalls: number;
        errorCalls: number;
        tokensSent: number;
        tokensReceived: number;
        totalTokens: number;
        costUsd: number;
        unitsCount: number;
        durationSum: number;
        lastUsedAt: string | null;
      }
    >();

    for (const p of Object.keys(PROVIDER_META)) {
      providerMap.set(p, {
        totalCalls: 0,
        successCalls: 0,
        errorCalls: 0,
        tokensSent: 0,
        tokensReceived: 0,
        totalTokens: 0,
        costUsd: 0,
        unitsCount: 0,
        durationSum: 0,
        lastUsedAt: null,
      });
    }

    const opMap = new Map<
      string,
      {
        provider: string;
        operation: string;
        modelOrActor: string | null;
        totalCalls: number;
        successCalls: number;
        errorCalls: number;
        tokensSent: number;
        tokensReceived: number;
        totalTokens: number;
        costUsd: number;
        unitsCount: number;
        durationSum: number;
      }
    >();

    for (const ev of events) {
      totalCalls += 1;
      if (ev.status === "SUCCESS") successCalls += 1;
      else errorCalls += 1;

      tokensSent += ev.tokensSent;
      tokensReceived += ev.tokensReceived;
      totalTokens += ev.totalTokens;
      costUsd += ev.costUsd;
      totalDurationMs += ev.durationMs;

      const pBucket = providerMap.get(ev.provider) ?? {
        totalCalls: 0,
        successCalls: 0,
        errorCalls: 0,
        tokensSent: 0,
        tokensReceived: 0,
        totalTokens: 0,
        costUsd: 0,
        unitsCount: 0,
        durationSum: 0,
        lastUsedAt: null,
      };
      pBucket.totalCalls += 1;
      if (ev.status === "SUCCESS") pBucket.successCalls += 1;
      else pBucket.errorCalls += 1;
      pBucket.tokensSent += ev.tokensSent;
      pBucket.tokensReceived += ev.tokensReceived;
      pBucket.totalTokens += ev.totalTokens;
      pBucket.costUsd += ev.costUsd;
      pBucket.unitsCount += ev.unitsCount;
      pBucket.durationSum += ev.durationMs;
      if (!pBucket.lastUsedAt) {
        pBucket.lastUsedAt = ev.createdAt.toISOString();
      }
      providerMap.set(ev.provider, pBucket);

      const opKey = `${ev.provider}::${ev.operation}::${ev.modelOrActor ?? ""}`;
      const opBucket = opMap.get(opKey) ?? {
        provider: ev.provider,
        operation: ev.operation,
        modelOrActor: ev.modelOrActor,
        totalCalls: 0,
        successCalls: 0,
        errorCalls: 0,
        tokensSent: 0,
        tokensReceived: 0,
        totalTokens: 0,
        costUsd: 0,
        unitsCount: 0,
        durationSum: 0,
      };
      opBucket.totalCalls += 1;
      if (ev.status === "SUCCESS") opBucket.successCalls += 1;
      else opBucket.errorCalls += 1;
      opBucket.tokensSent += ev.tokensSent;
      opBucket.tokensReceived += ev.tokensReceived;
      opBucket.totalTokens += ev.totalTokens;
      opBucket.costUsd += ev.costUsd;
      opBucket.unitsCount += ev.unitsCount;
      opBucket.durationSum += ev.durationMs;
      opMap.set(opKey, opBucket);
    }

    const dbConfiguredByProvider: Record<string, boolean> = {
      apify: Boolean(providerKeys.apifyApiToken),
      getprospect: Boolean(providerKeys.getProspectApiKey),
      hunter: Boolean(providerKeys.hunterApiKey),
      serper: Boolean(providerKeys.serperApiKey),
      contactout: Boolean(providerKeys.contactOutApiKey),
      signalhire: Boolean(providerKeys.signalHireApiKey),
    };

    const providers: ApiProviderSummaryDTO[] = Array.from(
      providerMap.entries()
    ).map(([provider, b]) => {
      const meta = PROVIDER_META[provider] ?? {
        label: provider,
        isConfigured: () => false,
      };
      return {
        provider,
        label: meta.label,
        configured: Boolean(dbConfiguredByProvider[provider] ?? meta.isConfigured()),
        totalCalls: b.totalCalls,
        successCalls: b.successCalls,
        errorCalls: b.errorCalls,
        tokensSent: b.tokensSent,
        tokensReceived: b.tokensReceived,
        totalTokens: b.totalTokens,
        costUsd: Number(b.costUsd.toFixed(4)),
        unitsCount: b.unitsCount,
        avgDurationMs:
          b.totalCalls > 0 ? Math.round(b.durationSum / b.totalCalls) : 0,
        lastUsedAt: b.lastUsedAt,
      };
    });

    const operations: ApiOperationBreakdownDTO[] = Array.from(opMap.values())
      .map((o) => ({
        provider: o.provider,
        operation: o.operation,
        modelOrActor: o.modelOrActor,
        totalCalls: o.totalCalls,
        successCalls: o.successCalls,
        errorCalls: o.errorCalls,
        tokensSent: o.tokensSent,
        tokensReceived: o.tokensReceived,
        totalTokens: o.totalTokens,
        costUsd: Number(o.costUsd.toFixed(4)),
        unitsCount: o.unitsCount,
        avgDurationMs:
          o.totalCalls > 0 ? Math.round(o.durationSum / o.totalCalls) : 0,
      }))
      .sort((a, b) => b.totalCalls - a.totalCalls);

    const recentEvents = events.slice(0, 50).map((ev) => ({
      id: ev.id,
      provider: ev.provider,
      operation: ev.operation,
      model_or_actor: ev.modelOrActor,
      status: ev.status,
      http_status: ev.httpStatus,
      tokens_sent: ev.tokensSent,
      tokens_received: ev.tokensReceived,
      total_tokens: ev.totalTokens,
      cost_usd: Number(ev.costUsd.toFixed(4)),
      units_count: ev.unitsCount,
      duration_ms: ev.durationMs,
      error_message: ev.errorMessage,
      search_run_id: ev.searchRunId,
      created_at: ev.createdAt.toISOString(),
    }));

    return NextResponse.json({
      range,
      summary: {
        totalCalls,
        successCalls,
        errorCalls,
        successRate:
          totalCalls > 0 ? Math.round((successCalls / totalCalls) * 100) : 100,
        tokensSent,
        tokensReceived,
        totalTokens,
        costUsd: Number(costUsd.toFixed(4)),
        avgDurationMs:
          totalCalls > 0 ? Math.round(totalDurationMs / totalCalls) : 0,
      },
      providers,
      operations,
      recentEvents,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/admin/api-stats failed:", err);
    return NextResponse.json(
      { error: "Failed to load API usage statistics." },
      { status: 500 }
    );
  }
}
