"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  History,
  IndianRupee,
  Loader2,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import type {
  RunLogEntryDTO,
  RunLogLevel,
  RunLogSource,
  SearchRunDTO,
  SearchRunStatus,
} from "@/types/leads";
import { cn, formatInrFromUsd } from "@/lib/utils";

type FilterTab =
  | "ALL"
  | "APIFY"
  | "FUNNEL"
  | "WEBSITE_MX"
  | "GEMINI_SEARCH"
  | "ERRORS";

export interface SearchRunHistorySummary {
  id: string;
  industryDomain: string;
  locations: string[];
  portals: string[];
  status: SearchRunStatus;
  progressPercent: number;
  jobsFound: number;
  companiesUpserted: number;
  consultanciesFiltered: number;
  createdAt: string;
  logCount: number;
  totalCostUsd: number;
}

interface ExecutionLogsDrawerProps {
  isOpen: boolean;
  runId: string | null;
  initialRun?: SearchRunDTO | null;
  onClose: () => void;
  onSelectRunId?: (runId: string) => void;
}

const ACTIVE_STATUSES = new Set<SearchRunStatus>([
  "QUEUED",
  "SCRAPING_PORTALS",
  "AI_FILTERING",
  "ENRICHING_CONTACTS",
]);

function isFunnelSource(source: RunLogSource): boolean {
  return source === "NORMALIZER" || source === "FILTER" || source === "DB_SAVE";
}

function formatLogTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleTimeString("en-IN", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function levelBadgeClass(level: RunLogLevel): string {
  switch (level) {
    case "SUCCESS":
      return "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
    case "WARN":
      return "bg-amber-500/15 text-amber-300 border-amber-500/30";
    case "ERROR":
      return "bg-rose-500/20 text-rose-300 border-rose-500/40";
    default:
      return "bg-sky-500/15 text-sky-300 border-sky-500/30";
  }
}

function sourceBadgeClass(source: RunLogSource): string {
  switch (source) {
    case "APIFY":
      return "bg-purple-500/15 text-purple-300 border-purple-500/30";
    case "GEMINI_SEARCH":
      return "bg-indigo-500/15 text-indigo-300 border-indigo-500/30";
    case "WEBSITE_MX":
      return "bg-teal-500/15 text-teal-300 border-teal-500/30";
    case "NORMALIZER":
    case "FILTER":
      return "bg-amber-500/15 text-amber-200 border-amber-500/30";
    case "DB_SAVE":
      return "bg-emerald-500/15 text-emerald-200 border-emerald-500/30";
    default:
      return "bg-slate-700 text-slate-200 border-slate-600";
  }
}

export function ExecutionLogsDrawer({
  isOpen,
  runId,
  initialRun,
  onClose,
  onSelectRunId,
}: ExecutionLogsDrawerProps) {
  const [runData, setRunData] = useState<SearchRunDTO | null>(initialRun ?? null);
  const [historyRuns, setHistoryRuns] = useState<SearchRunHistorySummary[]>([]);
  const [activeTab, setActiveTab] = useState<FilterTab>("ALL");
  const [expandedIndices, setExpandedIndices] = useState<Record<number, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchRunDetails = useCallback(async (targetId: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/search-runs/${targetId}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { searchRun?: SearchRunDTO };
      if (data.searchRun) {
        setRunData(data.searchRun);
      }
    } catch {
      // keep existing logs visible on transient fetch failure
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchRunHistory = useCallback(async () => {
    try {
      const res = await fetch("/api/search-runs?limit=15", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { runs?: SearchRunHistorySummary[] };
      if (Array.isArray(data.runs)) {
        setHistoryRuns(data.runs);
        if (!runId && data.runs.length > 0 && onSelectRunId) {
          onSelectRunId(data.runs[0].id);
        }
      }
    } catch {
      // non-fatal
    }
  }, [runId, onSelectRunId]);

  useEffect(() => {
    if (!isOpen) return;
    setExpandedIndices({});
    void fetchRunHistory();
    if (runId) {
      if (initialRun && initialRun.id === runId) {
        setRunData(initialRun);
      }
      void fetchRunDetails(runId);
    }
  }, [isOpen, runId, initialRun, fetchRunDetails, fetchRunHistory]);

  // Auto-refresh every 3 seconds while the viewed run is still executing
  const isRunActive = runData ? ACTIVE_STATUSES.has(runData.status) : false;

  useEffect(() => {
    if (!isOpen || !runId || !isRunActive) return;
    const timer = setInterval(() => {
      void fetchRunDetails(runId);
    }, 3000);
    return () => clearInterval(timer);
  }, [isOpen, runId, isRunActive, fetchRunDetails]);

  const logs: RunLogEntryDTO[] = useMemo(() => {
    if (!runData || !Array.isArray(runData.runLogs)) return [];
    return runData.runLogs;
  }, [runData]);

  const counts = useMemo(() => {
    return {
      ALL: logs.length,
      APIFY: logs.filter((l) => l.source === "APIFY").length,
      FUNNEL: logs.filter((l) => isFunnelSource(l.source)).length,
      WEBSITE_MX: logs.filter((l) => l.source === "WEBSITE_MX").length,
      GEMINI_SEARCH: logs.filter((l) => l.source === "GEMINI_SEARCH").length,
      ERRORS: logs.filter((l) => l.level === "ERROR").length,
    };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    switch (activeTab) {
      case "APIFY":
        return logs.filter((l) => l.source === "APIFY");
      case "FUNNEL":
        return logs.filter((l) => isFunnelSource(l.source));
      case "WEBSITE_MX":
        return logs.filter((l) => l.source === "WEBSITE_MX");
      case "GEMINI_SEARCH":
        return logs.filter((l) => l.source === "GEMINI_SEARCH");
      case "ERRORS":
        return logs.filter((l) => l.level === "ERROR");
      default:
        return logs;
    }
  }, [logs, activeTab]);

  // Extract funnel summary + total INR cost from logs & run record
  const funnelSummary = useMemo(() => {
    let rawCount = 0;
    let validSchema = 0;
    let inWindow = runData?.jobsFound ?? 0;
    let directCompanies = 0;
    const savedCompanies = runData?.companiesUpserted ?? 0;
    let targetLeadsPerRun = 40;
    let totalCostUsd = 0;

    for (const entry of logs) {
      const m = entry.meta;
      if (!m) continue;

      if (
        entry.source === "FILTER" &&
        typeof m.rawScrapedCount === "number"
      ) {
        rawCount = m.rawScrapedCount;
        if (typeof m.validNormalizedCount === "number") {
          validSchema = m.validNormalizedCount;
        }
        if (typeof m.inWindowCount === "number") {
          inWindow = m.inWindowCount;
        }
        if (typeof m.directCompaniesCount === "number") {
          directCompanies = m.directCompaniesCount;
        }
        if (typeof m.targetLeadsPerRun === "number") {
          targetLeadsPerRun = m.targetLeadsPerRun;
        }
      }

      if (entry.source === "DB_SAVE" && typeof m.totalCostUsd === "number") {
        totalCostUsd = m.totalCostUsd;
      }
    }

    if (rawCount === 0) {
      // Live sum while scraping is still underway
      for (const entry of logs) {
        if (
          entry.source === "NORMALIZER" &&
          typeof entry.meta?.rawCount === "number"
        ) {
          rawCount += entry.meta.rawCount;
        }
        if (
          entry.source === "NORMALIZER" &&
          typeof entry.meta?.validNormalizedCount === "number"
        ) {
          validSchema += entry.meta.validNormalizedCount;
        }
      }
    }

    if (totalCostUsd === 0) {
      const historyMatch = historyRuns.find((h) => h.id === runData?.id);
      if (historyMatch && historyMatch.totalCostUsd > 0) {
        totalCostUsd = historyMatch.totalCostUsd;
      } else {
        for (const entry of logs) {
          if (typeof entry.meta?.costUsd === "number") {
            totalCostUsd += entry.meta.costUsd;
          }
        }
      }
    }

    return {
      rawCount,
      validSchema,
      inWindow,
      directCompanies: directCompanies || savedCompanies,
      savedCompanies,
      targetLeadsPerRun,
      totalCostUsd,
    };
  }, [logs, runData, historyRuns]);

  const toggleExpand = (idx: number) => {
    setExpandedIndices((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const handleCopyLogs = async () => {
    const text = filteredLogs
      .map((l) => {
        const metaStr = l.meta ? `\n  meta: ${JSON.stringify(l.meta)}` : "";
        return `[${l.timestamp}] [${l.level}] [${l.source}] ${l.message}${metaStr}`;
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(
        text || `No logs available for run ${runId || ""}`
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard fallback ignored
    }
  };

  if (!isOpen) return null;

  const tabs: Array<{ key: FilterTab; label: string; count: number }> = [
    { key: "ALL", label: "All", count: counts.ALL },
    { key: "APIFY", label: "Apify API", count: counts.APIFY },
    { key: "FUNNEL", label: "Funnel & Filters", count: counts.FUNNEL },
    { key: "WEBSITE_MX", label: "Website / MX", count: counts.WEBSITE_MX },
    { key: "GEMINI_SEARCH", label: "Gemini Web Search", count: counts.GEMINI_SEARCH },
    { key: "ERRORS", label: "Errors Only", count: counts.ERRORS },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-4xl flex-col bg-slate-950 text-slate-100 shadow-2xl border-l border-slate-800">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
              <Terminal className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white">
                  Pipeline Execution &amp; Observability Logs
                </h2>
                {isRunActive && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] font-medium text-indigo-300 border border-indigo-500/30">
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    Auto-refresh 3s
                  </span>
                )}
              </div>
              <p className="text-[11px] font-mono text-slate-400">
                {runData
                  ? `${runData.industryDomain} • ${runData.portals.join(", ")} • ${runData.status} (${runData.progressPercent}%)`
                  : "Select a run to inspect live API & enrichment events"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {historyRuns.length > 0 && onSelectRunId && (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs">
                <History className="h-3.5 w-3.5 text-slate-400" />
                <select
                  value={runId ?? ""}
                  onChange={(e) => {
                    if (e.target.value) onSelectRunId(e.target.value);
                  }}
                  aria-label="Select Search Run History"
                  className="bg-transparent text-xs text-slate-200 focus:outline-none max-w-[210px]"
                >
                  {historyRuns.map((hr) => (
                    <option
                      key={hr.id}
                      value={hr.id}
                      className="bg-slate-900 text-slate-100"
                    >
                      {new Date(hr.createdAt).toLocaleString("en-IN", {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}{" "}
                      · {hr.industryDomain.split(" ")[0]} ({hr.companiesUpserted}{" "}
                      leads · {formatInrFromUsd(hr.totalCostUsd)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => runId && void fetchRunDetails(runId)}
              disabled={!runId || loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", loading && "animate-spin")}
              />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => void handleCopyLogs()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Logs
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Logs Drawer"
              className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Funnel Summary Strip + Total INR Cost */}
        <div className="border-b border-slate-800 bg-slate-900/70 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-mono">
              <span className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300">
                Raw Scraped:{" "}
                <strong className="text-white">{funnelSummary.rawCount}</strong>
              </span>
              <span className="text-slate-600">→</span>
              <span className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300">
                Filtered / In-Window:{" "}
                <strong className="text-sky-300">
                  {funnelSummary.inWindow}
                </strong>
              </span>
              <span className="text-slate-600">→</span>
              <span className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300">
                Unique Companies:{" "}
                <strong className="text-indigo-300">
                  {funnelSummary.directCompanies}
                </strong>
              </span>
              <span className="text-slate-600">→</span>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-300">
                Saved:{" "}
                <strong className="text-emerald-200">
                  {funnelSummary.savedCompanies}/{funnelSummary.targetLeadsPerRun}
                </strong>
              </span>
            </div>

            <div className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
              <IndianRupee className="h-3.5 w-3.5" />
              Run Cost:{" "}
              <strong className="text-white">
                {formatInrFromUsd(funnelSummary.totalCostUsd)}
              </strong>
            </div>
          </div>
        </div>

        {/* Source Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 bg-slate-900/40 px-5 py-2.5">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition",
                activeTab === tab.key
                  ? tab.key === "ERRORS"
                    ? "border-rose-500 bg-rose-600 text-white"
                    : "border-indigo-500 bg-indigo-600 text-white"
                  : "border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-800"
              )}
            >
              <span>{tab.label}</span>
              <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-[10px] font-mono">
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Log Entries Terminal Body */}
        <div className="flex-1 overflow-y-auto p-4 font-mono text-xs space-y-1.5">
          {!runId ? (
            <div className="flex h-full flex-col items-center justify-center text-slate-500 gap-2 py-12">
              <Activity className="h-6 w-6 text-slate-600" />
              <p>Select or start a Search Run to inspect structured logs.</p>
            </div>
          ) : filteredLogs.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-slate-500 gap-2 py-12">
              <Terminal className="h-6 w-6 text-slate-600" />
              <p>
                {loading
                  ? "Loading run logs..."
                  : isRunActive
                  ? "Waiting for first pipeline events..."
                  : "No log entries match this filter."}
              </p>
            </div>
          ) : (
            filteredLogs.map((entry, idx) => {
              const hasMeta =
                entry.meta && Object.keys(entry.meta).length > 0;
              const isExpanded = Boolean(expandedIndices[idx]);

              return (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  className={cn(
                    "rounded-lg border px-3 py-2 transition",
                    entry.level === "ERROR"
                      ? "border-rose-500/30 bg-rose-950/30"
                      : "border-slate-800 bg-slate-900/70 hover:border-slate-700"
                  )}
                >
                  <div
                    role={hasMeta ? "button" : undefined}
                    tabIndex={hasMeta ? 0 : undefined}
                    onClick={() => hasMeta && toggleExpand(idx)}
                    onKeyDown={(e) => {
                      if (hasMeta && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        toggleExpand(idx);
                      }
                    }}
                    className={cn(
                      "flex items-start gap-2",
                      hasMeta && "cursor-pointer"
                    )}
                  >
                    <span className="mt-0.5 shrink-0 text-slate-500">
                      {hasMeta ? (
                        isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
                        )
                      ) : (
                        <span className="inline-block w-3.5" />
                      )}
                    </span>

                    <span className="shrink-0 text-[11px] text-slate-500">
                      {formatLogTime(entry.timestamp)}
                    </span>

                    <span
                      className={cn(
                        "shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase",
                        levelBadgeClass(entry.level)
                      )}
                    >
                      {entry.level}
                    </span>

                    <span
                      className={cn(
                        "shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold",
                        sourceBadgeClass(entry.source)
                      )}
                    >
                      {entry.source}
                    </span>

                    <span className="flex-1 break-words text-slate-100 leading-relaxed">
                      {entry.message}
                    </span>
                  </div>

                  {hasMeta && isExpanded && (
                    <pre className="mt-2 ml-6 overflow-x-auto rounded border border-slate-800 bg-slate-950 p-2.5 text-[11px] text-slate-300">
                      {JSON.stringify(entry.meta, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
