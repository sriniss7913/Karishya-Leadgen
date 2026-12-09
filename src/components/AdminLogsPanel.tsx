"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Download,
  FileText,
  Info,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import type { AppLogDTO, AppLogLevel } from "@/types/admin";
import { cn, formatInrFromUsd } from "@/lib/utils";

type LevelFilter = "ALL" | AppLogLevel;
type LogViewTab = "activity" | "usage" | "system";

interface AdminLogUserRef {
  id: string;
  fullName: string;
  email: string;
  role: string;
}

interface ActivityLogRow {
  id: string;
  actionType: string;
  summary: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  user: AdminLogUserRef | null;
  companyLead: { id: string; companyName: string } | null;
}

interface ApiUsageLogRow {
  id: string;
  provider: string;
  operation: string;
  status: string;
  model: string | null;
  creditsUsed: number;
  estimatedUsd: number;
  createdAt: string;
  user: AdminLogUserRef | null;
}

function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

export function AdminLogsPanel() {
  const [viewTab, setViewTab] = useState<LogViewTab>("activity");
  const [logs, setLogs] = useState<AppLogDTO[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRow[]>([]);
  const [apiUsageLogs, setApiUsageLogs] = useState<ApiUsageLogRow[]>([]);
  const [logUsers, setLogUsers] = useState<AdminLogUserRef[]>([]);
  const [counts, setCounts] = useState({ total: 0, error: 0, warn: 0, info: 0 });
  const [sources, setSources] = useState<string[]>([]);

  const [levelFilter, setLevelFilter] = useState<LevelFilter>("ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [userFilter, setUserFilter] = useState("ALL");
  const [startDateFilter, setStartDateFilter] = useState("");
  const [endDateFilter, setEndDateFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const clearDialogRef = useRef<HTMLDialogElement>(null);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (levelFilter !== "ALL") params.set("level", levelFilter);
      if (sourceFilter !== "ALL") params.set("source", sourceFilter);
      if (userFilter !== "ALL") params.set("userId", userFilter);
      if (startDateFilter) params.set("startDate", startDateFilter);
      if (endDateFilter) params.set("endDate", endDateFilter);
      if (searchQuery.trim()) params.set("search", searchQuery.trim());
      params.set("limit", "200");

      const res = await fetch(`/api/admin/logs?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load application logs.");
        return;
      }
      setLogs(data.logs ?? []);
      setActivityLogs(data.activityLogs ?? []);
      setApiUsageLogs(data.apiUsageLogs ?? []);
      if (data.users) setLogUsers(data.users);
      if (data.counts) setCounts(data.counts);
      if (data.sources) setSources(data.sources);
    } catch {
      setError("Network error while loading application logs.");
    } finally {
      setLoading(false);
    }
  }, [levelFilter, sourceFilter, userFilter, startDateFilter, endDateFilter, searchQuery]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  const buildExportUrl = (format: "csv" | "json" | "log") => {
    const params = new URLSearchParams();
    params.set("format", format);
    if (levelFilter !== "ALL") params.set("level", levelFilter);
    if (sourceFilter !== "ALL") params.set("source", sourceFilter);
    if (searchQuery.trim()) params.set("search", searchQuery.trim());
    return `/api/admin/logs/export?${params.toString()}`;
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    try {
      const params = new URLSearchParams();
      if (levelFilter !== "ALL") params.set("level", levelFilter);
      const res = await fetch(`/api/admin/logs?${params.toString()}`, {
        method: "DELETE",
      });
      if (res.ok) {
        clearDialogRef.current?.close();
        await fetchLogs();
      } else {
        const data = await res.json();
        setError(data.error || "Failed to clear logs.");
        clearDialogRef.current?.close();
      }
    } catch {
      setError("Network error while clearing logs.");
      clearDialogRef.current?.close();
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                id="app-logs-heading"
                className="text-sm font-bold text-slate-900"
              >
                Application Error &amp; Audit Logs
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Persisted across app &amp; worker containers in PostgreSQL so
                errors survive Coolify redeploys.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <a
                href={buildExportUrl("csv")}
                download
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </a>
              <a
                href={buildExportUrl("json")}
                download
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </a>
              <a
                href={buildExportUrl("log")}
                download
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <FileText className="h-3.5 w-3.5" />
                Export .log
              </a>

              <button
                type="button"
                onClick={() => void fetchLogs()}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", loading && "animate-spin")}
                />
                Refresh
              </button>

              <button
                type="button"
                onClick={() => clearDialogRef.current?.showModal()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                {(
                  [
                    { id: "activity", label: `Team Activity (${activityLogs.length})` },
                    { id: "usage", label: `API Credits (${apiUsageLogs.length})` },
                    { id: "system", label: `System Logs (${counts.total})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewTab(tab.id)}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-xs font-semibold transition",
                      viewTab === tab.id
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {viewTab === "system" && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "ALL", label: "All", count: counts.total },
                      { id: "ERROR", label: "Errors", count: counts.error },
                      { id: "WARN", label: "Warnings", count: counts.warn },
                      { id: "INFO", label: "Info", count: counts.info },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setLevelFilter(tab.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition",
                        levelFilter === tab.id
                          ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                          : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                      )}
                    >
                      {tab.label}
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[10px] font-mono",
                          tab.id === "ERROR" && tab.count > 0
                            ? "bg-rose-100 text-rose-800"
                            : "bg-slate-100 text-slate-700"
                        )}
                      >
                        {tab.count}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={userFilter}
                onChange={(e) => setUserFilter(e.target.value)}
                aria-label="Filter logs by user"
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
              >
                <option value="ALL">All Users</option>
                {logUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.role})
                  </option>
                ))}
              </select>

              <input
                type="date"
                value={startDateFilter}
                onChange={(e) => setStartDateFilter(e.target.value)}
                aria-label="From date"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="date"
                value={endDateFilter}
                onChange={(e) => setEndDateFilter(e.target.value)}
                aria-label="To date"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none"
              />

              {viewTab === "system" && (
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  aria-label="Filter logs by source"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="ALL">All Sources</option>
                  {sources.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              )}

              <search className="relative">
                <label htmlFor="log-search" className="sr-only">
                  Search logs
                </label>
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  id="log-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search summary, message..."
                  className="w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
              </search>
            </div>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="app-logs-heading"
          className="overflow-x-auto"
        >
          {viewTab === "activity" ? (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th scope="col" className="px-5 py-2.5">Timestamp (UTC)</th>
                  <th scope="col" className="px-4 py-2.5">User</th>
                  <th scope="col" className="px-4 py-2.5">Action</th>
                  <th scope="col" className="px-4 py-2.5">Lead</th>
                  <th scope="col" className="px-5 py-2.5">Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center text-slate-500">
                      <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                      Loading team activity...
                    </td>
                  </tr>
                ) : activityLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center text-slate-500">
                      No team activity logs match the current filter.
                    </td>
                  </tr>
                ) : (
                  activityLogs.map((item) => (
                    <tr key={item.id} className="align-top hover:bg-slate-50/70">
                      <td className="px-5 py-3 whitespace-nowrap font-mono text-[11px] text-slate-500">
                        {formatUtcTimestamp(item.createdAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {item.user ? (
                          <div>
                            <div className="font-semibold text-slate-800">{item.user.fullName}</div>
                            <div className="text-[11px] text-slate-500">{item.user.email}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">System</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-mono text-[11px] text-indigo-700">
                          {item.actionType}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-medium text-slate-700">
                        {item.companyLead?.companyName ?? "—"}
                      </td>
                      <td className="px-5 py-3 text-slate-800">{item.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : viewTab === "usage" ? (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th scope="col" className="px-5 py-2.5">Timestamp (UTC)</th>
                  <th scope="col" className="px-4 py-2.5">User</th>
                  <th scope="col" className="px-4 py-2.5">Provider / Op</th>
                  <th scope="col" className="px-4 py-2.5">Credits</th>
                  <th scope="col" className="px-4 py-2.5">Model / Est INR</th>
                  <th scope="col" className="px-5 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                      <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                      Loading API usage logs...
                    </td>
                  </tr>
                ) : apiUsageLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-12 text-center text-slate-500">
                      No API usage events match the current filter.
                    </td>
                  </tr>
                ) : (
                  apiUsageLogs.map((u) => (
                    <tr key={u.id} className="align-top hover:bg-slate-50/70">
                      <td className="px-5 py-3 whitespace-nowrap font-mono text-[11px] text-slate-500">
                        {formatUtcTimestamp(u.createdAt)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {u.user ? (
                          <div>
                            <div className="font-semibold text-slate-800">{u.user.fullName}</div>
                            <div className="text-[11px] text-slate-500">{u.user.email}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">System / Cron</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-slate-700">
                        {u.provider} • {u.operation}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono font-semibold text-indigo-700">
                        {u.creditsUsed}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-slate-600">
                        {u.model ?? "—"} ({formatInrFromUsd(u.estimatedUsd)})
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap">
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                            u.status === "SUCCESS"
                              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                              : "border-amber-200 bg-amber-50 text-amber-800"
                          )}
                        >
                          {u.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th scope="col" className="px-5 py-2.5">
                  Timestamp (UTC)
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Level
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Source
                </th>
                <th scope="col" className="px-5 py-2.5">
                  Message &amp; Context
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-5 py-12 text-center text-slate-500"
                  >
                    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                    Loading application logs...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-5 py-12 text-center text-slate-500"
                  >
                    No logs match the current filter.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="align-top hover:bg-slate-50/70">
                    <td className="px-5 py-3 whitespace-nowrap font-mono text-[11px] text-slate-500">
                      {formatUtcTimestamp(log.created_at)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {log.level === "ERROR" ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-700">
                          <AlertCircle className="h-3 w-3" />
                          ERROR
                        </span>
                      ) : log.level === "WARN" ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          <AlertTriangle className="h-3 w-3" />
                          WARN
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700">
                          <Info className="h-3 w-3" />
                          INFO
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                        {log.source}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-800">
                      <div className="break-words">{log.message}</div>
                      {log.metadata && (
                        <details className="mt-1.5">
                          <summary className="cursor-pointer text-[11px] font-medium text-indigo-600 hover:text-indigo-700">
                            Metadata
                          </summary>
                          <pre className="mt-1 overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100">
                            {JSON.stringify(log.metadata, null, 2)}
                          </pre>
                        </details>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          )}
        </div>
      </section>

      <dialog
        ref={clearDialogRef}
        aria-labelledby="clear-logs-title"
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-0 shadow-xl"
      >
        <div className="p-6">
          <h1 id="clear-logs-title" className="text-base font-bold text-slate-900">
            Clear application logs?
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            This will delete{" "}
            {levelFilter === "ALL"
              ? "all stored log entries"
              : `all ${levelFilter} log entries`}{" "}
            from PostgreSQL. Consider exporting them first if you need an
            archive.
          </p>
          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => clearDialogRef.current?.close()}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleConfirmClear()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
            >
              {clearing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Clearing...
                </>
              ) : (
                "Clear Logs"
              )}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
