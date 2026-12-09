"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Globe,
  IndianRupee,
  Loader2,
  RefreshCw,
  Webhook,
  Zap,
} from "lucide-react";
import type { ApiStatsResponseDTO } from "@/types/admin";
import { cn, formatInrFromUsd, formatRelativeDate } from "@/lib/utils";

type RangeOption = "24h" | "7d" | "30d" | "all";

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function formatUtcShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

function providerIcon(provider: string) {
  switch (provider) {
    case "gemini":
      return <Cpu className="h-4 w-4 text-indigo-600" />;
    case "apify":
      return <Zap className="h-4 w-4 text-amber-600" />;
    case "apollo":
      return <Activity className="h-4 w-4 text-sky-600" />;
    case "dns_mx":
      return <Globe className="h-4 w-4 text-emerald-600" />;
    case "ats_webhook":
      return <Webhook className="h-4 w-4 text-violet-600" />;
    default:
      return <Activity className="h-4 w-4 text-slate-600" />;
  }
}

export function AdminApiStatsPanel() {
  const [range, setRange] = useState<RangeOption>("7d");
  const [stats, setStats] = useState<ApiStatsResponseDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/api-stats?range=${range}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load API usage statistics.");
        return;
      }
      setStats(data as ApiStatsResponseDTO);
    } catch {
      setError("Network error while fetching API usage statistics.");
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  return (
    <div className="space-y-6">
      {/* Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            External API Usage &amp; AI Token Telemetry
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Admin-only breakdown of Gemini tokens sent/received, Apify scraping
            spend, Apollo enrichment calls, DNS MX lookups, and ATS webhooks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-lg border border-slate-200 bg-slate-100/80 p-0.5">
            {(
              [
                { id: "24h", label: "24h" },
                { id: "7d", label: "7d" },
                { id: "30d", label: "30d" },
                { id: "all", label: "All Time" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-semibold transition",
                  range === opt.id
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void fetchStats()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {loading && !stats ? (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center text-xs text-slate-500 shadow-sm">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
          Loading API telemetry...
        </div>
      ) : stats ? (
        <>
          {/* Summary KPI Row */}
          <section className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            <SummaryCard
              label="Total API Requests"
              value={formatNumber(stats.summary.totalCalls)}
              sub={`${stats.summary.successRate}% success (${stats.summary.errorCalls} errors)`}
              icon={<Activity className="h-4 w-4 text-indigo-600" />}
              accent="bg-indigo-50 border-indigo-100"
            />
            <SummaryCard
              label="AI Tokens Sent"
              value={formatNumber(stats.summary.tokensSent)}
              sub="Prompt / input tokens"
              icon={<ArrowUpRight className="h-4 w-4 text-sky-600" />}
              accent="bg-sky-50 border-sky-100"
            />
            <SummaryCard
              label="AI Tokens Received"
              value={formatNumber(stats.summary.tokensReceived)}
              sub="Output / thinking tokens"
              icon={<ArrowDownLeft className="h-4 w-4 text-emerald-600" />}
              accent="bg-emerald-50 border-emerald-100"
            />
            <SummaryCard
              label="Total AI Tokens"
              value={formatNumber(stats.summary.totalTokens)}
              sub="Combined Gemini usage"
              icon={<Cpu className="h-4 w-4 text-violet-600" />}
              accent="bg-violet-50 border-violet-100"
            />
            <SummaryCard
              label="Apify Billed Cost (INR)"
              value={formatInrFromUsd(stats.summary.costUsd)}
              sub={`Avg latency ${stats.summary.avgDurationMs} ms`}
              icon={<IndianRupee className="h-4 w-4 text-amber-600" />}
              accent="bg-amber-50 border-amber-100"
            />
          </section>

          {/* Per-Provider Cards */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {stats.providers.map((p) => (
              <div
                key={p.provider}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50">
                      {providerIcon(p.provider)}
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        {p.label}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-500">
                        {p.lastUsedAt
                          ? `Last call ${formatRelativeDate(p.lastUsedAt)}`
                          : "No calls recorded yet"}
                      </p>
                    </div>
                  </div>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      p.configured
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-slate-100 text-slate-600"
                    )}
                  >
                    {p.configured ? "Configured" : "Not Configured"}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 text-center">
                  <div>
                    <div className="text-[10px] font-medium text-slate-500">
                      Calls
                    </div>
                    <div className="font-mono text-xs font-bold text-slate-900">
                      {formatNumber(p.totalCalls)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium text-slate-500">
                      Errors
                    </div>
                    <div
                      className={cn(
                        "font-mono text-xs font-bold",
                        p.errorCalls > 0 ? "text-rose-600" : "text-slate-700"
                      )}
                    >
                      {formatNumber(p.errorCalls)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium text-slate-500">
                      Avg ms
                    </div>
                    <div className="font-mono text-xs font-bold text-slate-900">
                      {formatNumber(p.avgDurationMs)}
                    </div>
                  </div>
                </div>

                {p.provider === "gemini" && (
                  <div className="flex items-center justify-between text-[11px] text-slate-600 border-t border-slate-100 pt-2">
                    <span>
                      Sent:{" "}
                      <strong className="font-mono text-slate-900">
                        {formatNumber(p.tokensSent)}
                      </strong>
                    </span>
                    <span>
                      Recv:{" "}
                      <strong className="font-mono text-slate-900">
                        {formatNumber(p.tokensReceived)}
                      </strong>
                    </span>
                    <span>
                      Total:{" "}
                      <strong className="font-mono text-indigo-700">
                        {formatNumber(p.totalTokens)}
                      </strong>
                    </span>
                  </div>
                )}

                {p.provider === "apify" && (
                  <div className="flex items-center justify-between text-[11px] text-slate-600 border-t border-slate-100 pt-2">
                    <span>
                      Items scraped:{" "}
                      <strong className="font-mono text-slate-900">
                        {formatNumber(p.unitsCount)}
                      </strong>
                    </span>
                    <span>
                      INR Cost:{" "}
                      <strong className="font-mono text-amber-700">
                        {formatInrFromUsd(p.costUsd)}
                      </strong>
                    </span>
                  </div>
                )}

                {p.provider !== "gemini" && p.provider !== "apify" && (
                  <div className="flex items-center justify-between text-[11px] text-slate-600 border-t border-slate-100 pt-2">
                    <span>
                      Records / lookups:{" "}
                      <strong className="font-mono text-slate-900">
                        {formatNumber(p.unitsCount)}
                      </strong>
                    </span>
                    <span>
                      Success:{" "}
                      <strong className="font-mono text-emerald-700">
                        {formatNumber(p.successCalls)}
                      </strong>
                    </span>
                  </div>
                )}
              </div>
            ))}
          </section>

          {/* Breakdown by Operation / Model / Actor */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3">
              <h3
                id="ops-breakdown-heading"
                className="text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                Per-API Endpoint / Model / Actor Breakdown
              </h3>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="ops-breakdown-heading"
              className="overflow-x-auto"
            >
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th scope="col" className="px-5 py-2.5">
                      Provider
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Operation
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Model / Actor / Path
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Calls (Err)
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Tokens Sent
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Tokens Recv
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Units
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Cost (INR)
                    </th>
                    <th scope="col" className="px-5 py-2.5 text-right">
                      Avg Latency
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.operations.length === 0 ? (
                    <tr>
                      <td
                        colSpan={9}
                        className="px-5 py-10 text-center text-slate-500"
                      >
                        No API calls recorded in this time window yet. Run a
                        discovery scan or enrichment to populate statistics.
                      </td>
                    </tr>
                  ) : (
                    stats.operations.map((op) => (
                      <tr
                        key={`${op.provider}-${op.operation}-${op.modelOrActor ?? ""}`}
                        className="hover:bg-slate-50/70"
                      >
                        <th
                          scope="row"
                          className="px-5 py-2.5 font-semibold text-slate-900 uppercase"
                        >
                          {op.provider}
                        </th>
                        <td className="px-4 py-2.5 font-mono text-slate-700">
                          {op.operation}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-500">
                          {op.modelOrActor || "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono">
                          <span className="font-semibold text-slate-900">
                            {formatNumber(op.totalCalls)}
                          </span>{" "}
                          {op.errorCalls > 0 && (
                            <span className="text-rose-600">
                              ({op.errorCalls})
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {op.tokensSent > 0 ? formatNumber(op.tokensSent) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {op.tokensReceived > 0
                            ? formatNumber(op.tokensReceived)
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {formatNumber(op.unitsCount)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {op.costUsd > 0 ? formatInrFromUsd(op.costUsd) : "—"}
                        </td>
                        <td className="px-5 py-2.5 text-right font-mono text-slate-600">
                          {op.avgDurationMs} ms
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent API Events */}
          <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3">
              <h3
                id="recent-api-events-heading"
                className="text-xs font-bold uppercase tracking-wider text-slate-700"
              >
                Recent API Calls (Latest 50)
              </h3>
            </div>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby="recent-api-events-heading"
              className="overflow-x-auto"
            >
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th scope="col" className="px-5 py-2.5">
                      Timestamp (UTC)
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Provider / Op
                    </th>
                    <th scope="col" className="px-4 py-2.5">
                      Status
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Tokens (In / Out)
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Cost / Units
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Duration
                    </th>
                    <th scope="col" className="px-5 py-2.5">
                      Details
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.recentEvents.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-5 py-10 text-center text-slate-500"
                      >
                        No recent API calls recorded.
                      </td>
                    </tr>
                  ) : (
                    stats.recentEvents.map((ev) => (
                      <tr key={ev.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-2.5 whitespace-nowrap font-mono text-[11px] text-slate-500">
                          {formatUtcShort(ev.created_at)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="font-semibold uppercase text-slate-800">
                            {ev.provider}
                          </span>{" "}
                          <span className="font-mono text-slate-600">
                            {ev.operation}
                          </span>
                          {ev.model_or_actor && (
                            <div className="text-[11px] font-mono text-slate-400">
                              {ev.model_or_actor}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          {ev.status === "SUCCESS" ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                              <CheckCircle2 className="h-3 w-3" />
                              OK{ev.http_status ? ` (${ev.http_status})` : ""}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                              <AlertCircle className="h-3 w-3" />
                              ERR{ev.http_status ? ` (${ev.http_status})` : ""}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {ev.total_tokens > 0
                            ? `${formatNumber(ev.tokens_sent)} / ${formatNumber(
                                ev.tokens_received
                              )}`
                            : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-700">
                          {ev.cost_usd > 0 ? formatInrFromUsd(ev.cost_usd) : ""}
                          {ev.cost_usd > 0 && ev.units_count > 0 ? " · " : ""}
                          {ev.units_count > 0 ? `${ev.units_count} items` : ev.cost_usd > 0 ? "" : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-slate-600">
                          {ev.duration_ms} ms
                        </td>
                        <td className="px-5 py-2.5 max-w-[260px] truncate text-rose-700">
                          {ev.error_message || (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  sub,
  icon,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-slate-500">{label}</div>
        <div className="mt-1 text-xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
          {value}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 truncate">{sub}</div>
      </div>
      <div
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border",
          accent
        )}
      >
        {icon}
      </div>
    </div>
  );
}
