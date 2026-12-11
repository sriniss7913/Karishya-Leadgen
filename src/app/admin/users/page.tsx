"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  HardDriveDownload,
  Inbox,
  KeyRound,
  Loader2,
  LogOut,
  Search,
  Shield,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type { PublicUserDTO } from "@/types/auth";
import { AdminAiEnginePanel } from "@/components/AdminAiEnginePanel";
import { AdminEmailSenderPanel } from "@/components/AdminEmailSenderPanel";
import { AdminBackupRestorePanel } from "@/components/AdminBackupRestorePanel";
import { AdminPipelineConfigPanel } from "@/components/AdminPipelineConfigPanel";
import { AdminApiStatsPanel } from "@/components/AdminApiStatsPanel";
import { AdminLogsPanel } from "@/components/AdminLogsPanel";
import { cn } from "@/lib/utils";

type UserFilter = "ALL" | "PENDING" | "APPROVED" | "REVOKED" | "ADMINS";
type AdminTab = "users" | "ai-engine" | "api-stats" | "logs";

function formatUtcDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  });
}

export default function AdminUsersPage() {
  const router = useRouter();

  const [currentUser, setCurrentUser] = useState<PublicUserDTO | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [adminTab, setAdminTab] = useState<AdminTab>("users");

  const [users, setUsers] = useState<PublicUserDTO[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [filter, setFilter] = useState<UserFilter>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [quotaDrafts, setQuotaDrafts] = useState<Record<string, string>>({});

  const [banner, setBanner] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Reset password modal state (native <dialog>)
  const resetDialogRef = useRef<HTMLDialogElement>(null);
  const [resetTarget, setResetTarget] = useState<PublicUserDTO | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  // Delete confirmation modal state (native <dialog>)
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicUserDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [backingUp, setBackingUp] = useState(false);

  const handleTriggerBackup = async () => {
    setBackingUp(true);
    setBanner(null);
    try {
      const res = await fetch("/api/admin/backup", { method: "POST" });
      const data = await res.json();
      if (!res.ok && !data.skipped) {
        setBanner({
          type: "error",
          text: data.error || "Database backup failed.",
        });
        return;
      }
      if (data.skipped) {
        setBanner({
          type: "error",
          text:
            data.error ||
            `Generated compressed snapshot (${data.sizeBytes ?? 0} bytes), but S3 credentials are not configured yet.`,
        });
      } else {
        setBanner({
          type: "success",
          text: `PostgreSQL backup uploaded to S3 (${data.key}, ${data.sizeBytes} bytes).`,
        });
      }
    } catch {
      setBanner({
        type: "error",
        text: "Network error while triggering database backup.",
      });
    } finally {
      setBackingUp(false);
    }
  };

  const handleSignOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }, [router]);

  const fetchUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const res = await fetch("/api/admin/users");
      if (res.status === 401 || res.status === 403) {
        router.replace(res.status === 401 ? "/login" : "/");
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to load users.",
        });
        return;
      }
      const list = (data.users ?? []) as PublicUserDTO[];
      setUsers(list);
      const nextDrafts: Record<string, string> = {};
      for (const u of list) {
        nextDrafts[u.id] = String(u.daily_api_limit);
      }
      setQuotaDrafts(nextDrafts);
    } catch {
      setBanner({
        type: "error",
        text: "Network error while loading user accounts.",
      });
    } finally {
      setLoadingUsers(false);
    }
  }, [router]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) {
          await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
          if (active) router.replace("/login");
          return;
        }
        const data = await res.json();
        const me = data.user as PublicUserDTO | undefined;
        if (!me) {
          if (active) router.replace("/login");
          return;
        }
        if (me.role !== "admin") {
          if (active) router.replace("/");
          return;
        }
        if (active) {
          setCurrentUser(me);
          setAuthChecking(false);
          void fetchUsers();
        }
      } catch {
        if (active) router.replace("/login");
      }
    })();

    return () => {
      active = false;
    };
  }, [router, fetchUsers]);

  const counts = useMemo(() => {
    const pending = users.filter((u) => !u.is_approved).length;
    const approved = users.filter((u) => u.is_approved && u.is_active).length;
    const revoked = users.filter((u) => u.is_approved && !u.is_active).length;
    const admins = users.filter((u) => u.role === "admin").length;
    return {
      total: users.length,
      pending,
      approved,
      revoked,
      admins,
    };
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === "PENDING" && u.is_approved) return false;
      if (filter === "APPROVED" && !(u.is_approved && u.is_active)) return false;
      if (filter === "REVOKED" && !(u.is_approved && !u.is_active)) return false;
      if (filter === "ADMINS" && u.role !== "admin") return false;

      if (q) {
        return (
          u.full_name.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [users, filter, searchQuery]);

  const handleToggleApproval = async (
    target: PublicUserDTO,
    approve: boolean
  ) => {
    setBusyUserId(target.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}/approve`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          is_approved: approve,
          is_active: approve,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to update user status.",
        });
        return;
      }
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? data.user : u))
      );
      setBanner({
        type: "success",
        text: approve
          ? `Approved access for ${target.full_name} (${target.email}).`
          : `Revoked access for ${target.full_name} (${target.email}).`,
      });
    } catch {
      setBanner({
        type: "error",
        text: "Failed to reach server while updating approval status.",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleChangeRole = async (
    target: PublicUserDTO,
    nextRole: "user" | "super_user"
  ) => {
    setBusyUserId(target.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}/approve`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to update user role.",
        });
        return;
      }
      const updated = data.user as PublicUserDTO;
      setUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      setQuotaDrafts((prev) => ({
        ...prev,
        [target.id]: String(updated.daily_api_limit),
      }));
      setBanner({
        type: "success",
        text: `Updated ${target.email} role to ${nextRole} (daily limit: ${updated.daily_api_limit}).`,
      });
    } catch {
      setBanner({
        type: "error",
        text: "Network error while updating user role.",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveQuota = async (target: PublicUserDTO) => {
    const rawLimit = Number(quotaDrafts[target.id] ?? target.daily_api_limit);
    if (!Number.isFinite(rawLimit) || rawLimit < -1) {
      setBanner({
        type: "error",
        text: "Daily API limit must be -1 (unlimited) or a non-negative integer.",
      });
      return;
    }

    setBusyUserId(target.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}/quota`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ daily_api_limit: Math.trunc(rawLimit) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to update daily quota.",
        });
        return;
      }
      const updated = data.user as PublicUserDTO;
      setUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      setQuotaDrafts((prev) => ({
        ...prev,
        [target.id]: String(updated.daily_api_limit),
      }));
      setBanner({
        type: "success",
        text: `Updated daily API quota for ${target.email} to ${
          updated.daily_api_limit < 0 ? "Unlimited" : updated.daily_api_limit
        }.`,
      });
    } catch {
      setBanner({
        type: "error",
        text: "Network error while updating user quota.",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const handleResetDailyQuota = async (target: PublicUserDTO) => {
    setBusyUserId(target.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}/quota`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset_today: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to reset daily counter.",
        });
        return;
      }
      const updated = data.user as PublicUserDTO;
      setUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      setBanner({
        type: "success",
        text: `Reset today's API usage counter to 0 for ${target.email}.`,
      });
    } catch {
      setBanner({
        type: "error",
        text: "Network error while resetting daily counter.",
      });
    } finally {
      setBusyUserId(null);
    }
  };

  const openResetModal = (target: PublicUserDTO) => {
    setResetTarget(target);
    setNewPassword("");
    setShowNewPassword(false);
    setResetError(null);
    resetDialogRef.current?.showModal();
  };

  const closeResetModal = () => {
    resetDialogRef.current?.close();
    setResetTarget(null);
    setNewPassword("");
    setResetError(null);
  };

  const handleResetPasswordSubmit = async (
    e: React.FormEvent<HTMLFormElement>
  ) => {
    e.preventDefault();
    if (!resetTarget) return;
    if (newPassword.length < 8) {
      setResetError("Password must be at least 8 characters.");
      return;
    }

    setResetting(true);
    setResetError(null);
    try {
      const res = await fetch(
        `/api/admin/users/${resetTarget.id}/reset-password`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: newPassword }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setResetError(data.error || "Failed to reset password.");
        return;
      }
      setBanner({
        type: "success",
        text: data.message || `Password updated for ${resetTarget.email}.`,
      });
      closeResetModal();
    } catch {
      setResetError("Network error while resetting password.");
    } finally {
      setResetting(false);
    }
  };

  const openDeleteModal = (target: PublicUserDTO) => {
    setDeleteTarget(target);
    deleteDialogRef.current?.showModal();
  };

  const closeDeleteModal = () => {
    deleteDialogRef.current?.close();
    setDeleteTarget(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/users/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          type: "error",
          text: data.error || "Failed to delete user.",
        });
        closeDeleteModal();
        return;
      }
      setUsers((prev) => prev.filter((u) => u.id !== deleteTarget.id));
      setBanner({
        type: "success",
        text: `Deleted user account ${deleteTarget.email}.`,
      });
      closeDeleteModal();
    } catch {
      setBanner({
        type: "error",
        text: "Network error while deleting user.",
      });
      closeDeleteModal();
    } finally {
      setDeleting(false);
    }
  };

  if (authChecking || !currentUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
          Verifying administrator session...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm"
            >
              <Sparkles className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                Karishya LeadGen AI
              </h1>
              <p className="text-[11px] text-slate-500">
                Admin Access Control &amp; User Approval Gate
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <nav
              aria-label="Primary navigation"
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1"
            >
              <Link
                href="/"
                className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:text-slate-900"
              >
                <Inbox className="h-3.5 w-3.5" />
                Lead Inbox
              </Link>
              <Link
                href="/admin/users"
                aria-current="page"
                className="inline-flex items-center gap-1.5 rounded-md bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm"
              >
                <Shield className="h-3.5 w-3.5" />
                Admin Panel
                {counts.pending > 0 && (
                  <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-mono text-amber-800">
                    {counts.pending}
                  </span>
                )}
              </Link>
            </nav>

            <div className="flex items-center gap-2 border-l border-slate-200 pl-3">
              <div className="hidden sm:block text-right">
                <div className="text-xs font-semibold text-slate-800">
                  {currentUser.full_name}
                </div>
                <div className="text-[10px] font-mono uppercase text-indigo-600">
                  Admin
                </div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-rose-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-6">
        {/* Admin Sub-Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Admin sections"
            className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-sm"
          >
          <button
            type="button"
            role="tab"
            aria-selected={adminTab === "users"}
            onClick={() => setAdminTab("users")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition",
              adminTab === "users"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            )}
          >
            <Users className="h-3.5 w-3.5" />
            Users &amp; Approvals
            {counts.pending > 0 && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-mono",
                  adminTab === "users"
                    ? "bg-white/20 text-white"
                    : "bg-amber-100 text-amber-800"
                )}
              >
                {counts.pending}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={adminTab === "ai-engine"}
            onClick={() => setAdminTab("ai-engine")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition",
              adminTab === "ai-engine"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            )}
          >
            <Cpu className="h-3.5 w-3.5" />
            Pipeline &amp; AI Settings
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={adminTab === "api-stats"}
            onClick={() => setAdminTab("api-stats")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition",
              adminTab === "api-stats"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            )}
          >
            <Activity className="h-3.5 w-3.5" />
            API Usage &amp; Tokens
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={adminTab === "logs"}
            onClick={() => setAdminTab("logs")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition",
              adminTab === "logs"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            )}
          >
            <FileText className="h-3.5 w-3.5" />
            Application Logs
          </button>
          </div>

          <button
            type="button"
            disabled={backingUp}
            onClick={() => void handleTriggerBackup()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
          >
            {backingUp ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
            ) : (
              <HardDriveDownload className="h-3.5 w-3.5 text-indigo-600" />
            )}
            {backingUp ? "Backing Up DB..." : "Backup Now (S3)"}
          </button>
        </div>

        {adminTab === "ai-engine" ? (
          <div className="space-y-6">
            <AdminPipelineConfigPanel />
            <AdminEmailSenderPanel />
            <AdminBackupRestorePanel />
            <AdminAiEnginePanel />
          </div>
        ) : adminTab === "api-stats" ? (
          <AdminApiStatsPanel />
        ) : adminTab === "logs" ? (
          <AdminLogsPanel />
        ) : (
          <>
        {/* Status Banner */}
        {banner && (
          <div
            role={banner.type === "error" ? "alert" : "status"}
            aria-live="polite"
            className={cn(
              "flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs font-medium",
              banner.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-emerald-200 bg-emerald-50 text-emerald-800"
            )}
          >
            <div className="flex items-center gap-2">
              {banner.type === "error" ? (
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              aria-label="Dismiss notification"
              className="rounded p-1 hover:bg-black/5"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* KPI Cards */}
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <StatCard
            label="Total Accounts"
            value={counts.total}
            icon={<Users className="h-4 w-4 text-indigo-600" />}
            accent="bg-indigo-50 border-indigo-100"
          />
          <StatCard
            label="Pending Approval"
            value={counts.pending}
            icon={<Clock className="h-4 w-4 text-amber-600" />}
            accent="bg-amber-50 border-amber-100"
          />
          <StatCard
            label="Approved & Active"
            value={counts.approved}
            icon={<ShieldCheck className="h-4 w-4 text-emerald-600" />}
            accent="bg-emerald-50 border-emerald-100"
          />
          <StatCard
            label="Revoked / Inactive"
            value={counts.revoked}
            icon={<ShieldOff className="h-4 w-4 text-rose-600" />}
            accent="bg-rose-50 border-rose-100"
          />
        </section>

        {/* User Directory & Approval Gate */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2
                  id="users-table-heading"
                  className="text-sm font-bold text-slate-900"
                >
                  Workspace Users &amp; Approval Queue
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Only approved and active accounts can sign in or trigger
                  Apify, Gemini, and Apollo workflows.
                </p>
              </div>

              <search className="relative">
                <label htmlFor="user-search" className="sr-only">
                  Search users by name or email
                </label>
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  id="user-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name or email..."
                  className="w-60 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                />
              </search>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "ALL", label: "All Users", count: counts.total },
                  {
                    id: "PENDING",
                    label: "Pending Approval",
                    count: counts.pending,
                  },
                  { id: "APPROVED", label: "Approved", count: counts.approved },
                  { id: "REVOKED", label: "Revoked", count: counts.revoked },
                  { id: "ADMINS", label: "Admins", count: counts.admins },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition",
                    filter === tab.id
                      ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  {tab.label}
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div
            tabIndex={0}
            role="region"
            aria-labelledby="users-table-heading"
            className="overflow-x-auto"
          >
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th scope="col" className="px-5 py-3">
                    User
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Role
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Access Status
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Daily API Quota
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Created (UTC)
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loadingUsers ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-12 text-center text-xs text-slate-500"
                    >
                      <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                      Loading workspace users...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-12 text-center text-xs text-slate-500"
                    >
                      No user accounts match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((user) => {
                    const isSelf = user.id === currentUser.id;
                    const isBusy = busyUserId === user.id;
                    const isApprovedActive = user.is_approved && user.is_active;

                    return (
                      <tr key={user.id} className="hover:bg-slate-50/70">
                        <th
                          scope="row"
                          className="px-5 py-3.5 font-normal text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">
                              {user.full_name}
                            </span>
                            {isSelf && (
                              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 border border-indigo-200">
                                You
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-mono text-slate-500 mt-0.5">
                            {user.email}
                          </div>
                        </th>

                        <td className="px-4 py-3.5">
                          {user.role === "admin" ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-indigo-700">
                              <Shield className="h-3 w-3" />
                              admin
                            </span>
                          ) : (
                            <select
                              value={user.role}
                              disabled={isBusy}
                              onChange={(e) =>
                                void handleChangeRole(
                                  user,
                                  e.target.value as "user" | "super_user"
                                )
                              }
                              aria-label={`Role for ${user.email}`}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
                            >
                              <option value="user">user (40/day)</option>
                              <option value="super_user">super_user (100/day)</option>
                            </select>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          {!user.is_approved ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                              <Clock className="h-3 w-3" />
                              Pending Approval
                            </span>
                          ) : user.is_active ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" />
                              Approved &amp; Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800">
                              <ShieldOff className="h-3 w-3" />
                              Revoked
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          {user.role === "admin" || user.daily_api_limit < 0 ? (
                            <span className="font-mono text-xs font-semibold text-indigo-700">
                              Unlimited ({user.api_calls_today} used today)
                            </span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs text-slate-600">
                                {user.api_calls_today} /
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={100000}
                                value={quotaDrafts[user.id] ?? String(user.daily_api_limit)}
                                onChange={(e) =>
                                  setQuotaDrafts((prev) => ({
                                    ...prev,
                                    [user.id]: e.target.value,
                                  }))
                                }
                                aria-label={`Daily API cap for ${user.email}`}
                                className="w-16 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleSaveQuota(user)}
                                className="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                              >
                                Save
                              </button>
                              {user.api_calls_today > 0 && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleResetDailyQuota(user)}
                                  className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-xs text-slate-500 whitespace-nowrap">
                          {formatUtcDate(user.created_at)}
                        </td>

                        <td className="px-5 py-3.5">
                          <div className="flex items-center justify-end gap-2">
                            {isApprovedActive ? (
                              <button
                                type="button"
                                disabled={isSelf || isBusy}
                                onClick={() =>
                                  void handleToggleApproval(user, false)
                                }
                                title={
                                  isSelf
                                    ? "You cannot revoke your own account"
                                    : "Revoke user access"
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ShieldOff className="h-3.5 w-3.5" />
                                )}
                                Revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleToggleApproval(user, true)
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                )}
                                Approve
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openResetModal(user)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              Reset Password
                            </button>

                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => openDeleteModal(user)}
                              title={
                                isSelf
                                  ? "You cannot delete your own account"
                                  : "Delete user account"
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
          </>
        )}
      </main>

      {/* Native <dialog> Modal: Reset User Password */}
      <dialog
        ref={resetDialogRef}
        aria-labelledby="reset-password-dialog-title"
        onClose={() => {
          setResetTarget(null);
          setNewPassword("");
          setResetError(null);
        }}
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-0 shadow-xl"
      >
        <div className="p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1
                id="reset-password-dialog-title"
                className="text-base font-bold text-slate-900"
              >
                Reset User Password
              </h1>
              {resetTarget && (
                <p className="mt-1 text-xs text-slate-500">
                  Set a new password for{" "}
                  <span className="font-semibold text-slate-700">
                    {resetTarget.full_name}
                  </span>{" "}
                  (<span className="font-mono">{resetTarget.email}</span>).
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={closeResetModal}
              aria-label="Close reset password dialog"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {resetError && (
            <div
              role="alert"
              className="mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{resetError}</span>
            </div>
          )}

          <form onSubmit={handleResetPasswordSubmit} className="mt-4 space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <label
                  htmlFor="admin-new-password"
                  className="block text-xs font-semibold text-slate-700"
                >
                  New Password
                </label>
                <button
                  type="button"
                  onClick={() => setShowNewPassword((p) => !p)}
                  aria-pressed={showNewPassword}
                  aria-label={
                    showNewPassword ? "Hide password" : "Show password"
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-indigo-600"
                >
                  {showNewPassword ? (
                    <>
                      <EyeOff className="h-3.5 w-3.5" />
                      Hide
                    </>
                  ) : (
                    <>
                      <Eye className="h-3.5 w-3.5" />
                      Show
                    </>
                  )}
                </button>
              </div>
              <input
                id="admin-new-password"
                name="new_password"
                type={showNewPassword ? "text" : "password"}
                autoComplete="new-password"
                autoFocus
                minLength={8}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={closeResetModal}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
              >
                {resetting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  "Save Password"
                )}
              </button>
            </div>
          </form>
        </div>
      </dialog>

      {/* Native <dialog> Confirmation Modal: Delete User */}
      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-user-dialog-title"
        onClose={() => setDeleteTarget(null)}
        className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-0 shadow-xl"
      >
        <div className="p-6">
          <h1
            id="delete-user-dialog-title"
            className="text-base font-bold text-slate-900"
          >
            Delete user account?
          </h1>
          {deleteTarget && (
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              This will permanently remove{" "}
              <span className="font-semibold text-slate-900">
                {deleteTarget.full_name}
              </span>{" "}
              (<span className="font-mono">{deleteTarget.email}</span>) and
              immediately revoke their workspace access. This action cannot be
              undone.
            </p>
          )}

          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              autoFocus
              onClick={closeDeleteModal}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
            >
              {deleting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete Account"
              )}
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

function StatCard({
  label,
  value,
  icon,
  accent,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex items-center justify-between">
      <div>
        <div className="text-xs font-medium text-slate-500">{label}</div>
        <div className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
          {value}
        </div>
      </div>
      <div
        className={cn(
          "flex h-10 w-10 items-center justify-center rounded-lg border",
          accent
        )}
      >
        {icon}
      </div>
    </div>
  );
}
