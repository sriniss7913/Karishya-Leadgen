"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDriveUpload,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface R2SnapshotItem {
  key: string;
  trigger: "manual" | "scheduled" | "pre_restore";
  createdAt: string;
  sizeKb: number;
  counts: {
    companyLeads: number;
    decisionMakers: number;
    jobSignals: number;
  };
}

function formatSnapshotDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function triggerBadgeClass(trigger: R2SnapshotItem["trigger"]): string {
  if (trigger === "scheduled") return "bg-emerald-100 text-emerald-800";
  if (trigger === "pre_restore") return "bg-amber-100 text-amber-800";
  return "bg-indigo-100 text-indigo-800";
}

function triggerLabel(trigger: R2SnapshotItem["trigger"]): string {
  if (trigger === "scheduled") return "Scheduled";
  if (trigger === "pre_restore") return "Pre-Restore";
  return "Manual";
}

export function AdminBackupRestorePanel() {
  const [configured, setConfigured] = useState(true);
  const [snapshots, setSnapshots] = useState<R2SnapshotItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<R2SnapshotItem | null>(
    null
  );
  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadSnapshots = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/backups", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to list R2 snapshots.",
        });
        return;
      }
      setConfigured(data.configured !== false);
      setSnapshots(Array.isArray(data.snapshots) ? data.snapshots : []);
    } catch {
      setBanner({
        type: "error",
        text: "Network error while loading R2 snapshots.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshots();
  }, [loadSnapshots]);

  const handleCreateSnapshot = async () => {
    setCreating(true);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/backups/create", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Snapshot creation failed.",
        });
        return;
      }
      setBanner({
        type: "success",
        text: `Snapshot created (${data.snapshot?.key}, ${data.snapshot?.sizeKb ?? 0} KB).`,
      });
      await loadSnapshots();
    } catch {
      setBanner({
        type: "error",
        text: "Network error while creating snapshot.",
      });
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmTarget) return;
    const key = confirmTarget.key;
    setRestoringKey(key);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/backups/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ snapshotKey: key }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Snapshot restore failed.",
        });
        return;
      }
      setConfirmTarget(null);
      setBanner({
        type: "success",
        text: `Restored ${data.restoredCompanies} companies, ${data.restoredDecisionMakers} contacts, and ${data.restoredJobSignals} jobs (safety backup: ${data.preRestoreSnapshotKey}).`,
      });
      await loadSnapshots();
    } catch {
      setBanner({
        type: "error",
        text: "Network error while restoring snapshot.",
      });
    } finally {
      setRestoringKey(null);
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Database className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Database Backup &amp; Restore
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Compressed PostgreSQL JSON snapshots stored in Cloudflare R2 / S3
              (automated every 24h, 30-day retention).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadSnapshots()}
            title="Refresh snapshots"
            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={cn("h-4 w-4", loading && "animate-spin")}
            />
          </button>

          <button
            type="button"
            disabled={creating || !configured}
            onClick={() => void handleCreateSnapshot()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
          >
            {creating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <HardDriveUpload className="h-3.5 w-3.5" />
            )}
            {creating ? "Creating Snapshot..." : "Create Snapshot Now"}
          </button>
        </div>
      </div>

      {!configured && (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          R2 / S3 object storage is not configured (`S3_BUCKET`, `S3_ACCESS_KEY_ID`,
          `S3_SECRET_ACCESS_KEY`). Configure environment variables to enable R2
          snapshots.
        </div>
      )}

      {banner && (
        <div
          className={cn(
            "mt-4 flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs",
            banner.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          )}
        >
          <span className="flex items-center gap-2">
            {banner.type === "success" ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            {banner.text}
          </span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
            <tr>
              <th className="px-3.5 py-2.5">Date &amp; Time</th>
              <th className="px-3.5 py-2.5">Trigger</th>
              <th className="px-3.5 py-2.5">
                Record Counts (Companies / Contacts / Jobs)
              </th>
              <th className="px-3.5 py-2.5">Size</th>
              <th className="px-3.5 py-2.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3.5 py-8 text-center text-slate-500"
                >
                  <Loader2 className="mx-auto mb-1.5 h-4 w-4 animate-spin text-indigo-600" />
                  Loading R2 snapshots...
                </td>
              </tr>
            ) : snapshots.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-3.5 py-8 text-center text-slate-500"
                >
                  No R2 database snapshots found yet. Click &ldquo;Create
                  Snapshot Now&rdquo; to create your first backup.
                </td>
              </tr>
            ) : (
              snapshots.map((snap) => (
                <tr key={snap.key} className="hover:bg-slate-50/80">
                  <td className="px-3.5 py-2.5">
                    <div className="font-medium text-slate-900">
                      {formatSnapshotDate(snap.createdAt)}
                    </div>
                    <div className="truncate font-mono text-[10px] text-slate-400">
                      {snap.key}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5">
                    <span
                      className={cn(
                        "inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold",
                        triggerBadgeClass(snap.trigger)
                      )}
                    >
                      {triggerLabel(snap.trigger)}
                    </span>
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-700">
                    {snap.counts.companyLeads} / {snap.counts.decisionMakers} /{" "}
                    {snap.counts.jobSignals}
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600">
                    {snap.sizeKb} KB
                  </td>
                  <td className="px-3.5 py-2.5 text-right">
                    <button
                      type="button"
                      disabled={restoringKey !== null}
                      onClick={() => setConfirmTarget(snap)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restore
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Restore Database from Snapshot?
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  A safety snapshot (<span className="font-mono">pre_restore</span>)
                  will be created automatically in R2 before restoring{" "}
                  <span className="font-mono font-semibold text-slate-800">
                    {confirmTarget.key}
                  </span>
                  . Restored company leads will have{" "}
                  <span className="font-mono">deletedAt = null</span>.
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={restoringKey !== null}
                onClick={() => setConfirmTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={restoringKey !== null}
                onClick={() => void handleConfirmRestore()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {restoringKey ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                {restoringKey ? "Restoring..." : "Confirm Restore"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
