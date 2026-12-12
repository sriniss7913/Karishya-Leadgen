"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  History,
  IndianRupee,
  Loader2,
  Radar,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  XCircle,
} from "lucide-react";
import { ChipInput } from "@/components/ChipInput";
import { ExecutionLogsDrawer } from "@/components/ExecutionLogsDrawer";
import { useDiscoveryProgress } from "@/components/DiscoveryProgressContext";
import {
  USER_PROGRESS_STEPS,
  isAdminRole,
  resolveGenericStage,
} from "@/lib/runSanitizer";
import type {
  DateFilterType,
  SearchRunDTO,
  SearchRunStatus,
} from "@/types/leads";
import {
  CANONICAL_INDUSTRY_DOMAINS,
  DEFAULT_INDUSTRY_DOMAIN,
} from "@/lib/industryDomains";
import {
  COMPANY_SIZE_TIER_SPECS,
  DEFAULT_COMPANY_SIZE_TIERS,
  formatCompanySizeTierSummary,
  type CompanySizeTier,
} from "@/lib/companySizeTiers";
import {
  PORTAL_OPTIONS,
  cn,
  formatInrFromUsd,
} from "@/lib/utils";

interface DiscoveryPanelProps {
  geminiConfigured: boolean;
  apifyConfigured: boolean;
  apolloConfigured: boolean;
  userRole?: string;
  targetLeadsPerRun?: number;
  targetLeadsPerPortal?: number;
  remainingCredits: number | null;
  dailyApiLimit: number;
  onDiscoveryCompleted: (dateFilterType?: DateFilterType) => Promise<void>;
  onQuotaUpdated?: () => Promise<void>;
}

const DATE_OPTIONS: Array<{ value: DateFilterType; label: string }> = [
  { value: "PAST_24H", label: "Past 24 Hours" },
  { value: "PAST_3D", label: "Past 3 Days" },
  { value: "PAST_7D", label: "Past 7 Days" },
  { value: "PAST_14D", label: "Past 14 Days" },
  { value: "PAST_30D", label: "Past 30 Days" },
  { value: "CUSTOM_RANGE", label: "Custom Date Range" },
];

const PIPELINE_STEPS: Array<{ key: SearchRunStatus; label: string }> = [
  { key: "QUEUED", label: "Queued" },
  { key: "SCRAPING_PORTALS", label: "Scraping Portals" },
  { key: "AI_FILTERING", label: "AI Filtering" },
  { key: "ENRICHING_CONTACTS", label: "Contact Waterfall" },
];

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function DiscoveryPanel({
  geminiConfigured,
  apifyConfigured,
  apolloConfigured,
  userRole,
  targetLeadsPerRun = 40,
  targetLeadsPerPortal = 10,
  remainingCredits,
  dailyApiLimit,
  onDiscoveryCompleted,
  onQuotaUpdated,
}: DiscoveryPanelProps) {
  const isAdmin = isAdminRole(userRole);
  const {
    activeRun,
    isRunning,
    isCancelling,
    elapsedSec,
    errorMsg,
    activityLog,
    startTrackingRun,
    cancelActiveRun,
    setErrorMsg,
    appendActivity,
    resetActivity,
  } = useDiscoveryProgress();

  const [industryDomain, setIndustryDomain] = useState<string>(
    DEFAULT_INDUSTRY_DOMAIN
  );
  const [targetRoles, setTargetRoles] = useState<string[]>([]);
  const [locations, setLocations] = useState<string[]>([
    "Chennai",
    "Coimbatore",
    "Bengaluru",
  ]);
  const [portals, setPortals] = useState<string[]>([
    "LinkedIn",
    "Indeed",
    "Naukri",
    "Shine",
  ]);
  const [companySizeTiers, setCompanySizeTiers] = useState<CompanySizeTier[]>(
    DEFAULT_COMPANY_SIZE_TIERS
  );
  const [excludeConsultancies, setExcludeConsultancies] = useState(true);
  const [dateFilterType, setDateFilterType] =
    useState<DateFilterType>("PAST_7D");
  const [customStartDate, setCustomStartDate] = useState<string>("");
  const [customEndDate, setCustomEndDate] = useState<string>("");
  const [isCachedHit, setIsCachedHit] = useState(false);
  const [logsDrawerOpen, setLogsDrawerOpen] = useState(false);
  const [viewedRunId, setViewedRunId] = useState<string | null>(null);

  const openLogsForRun = (targetRunId?: string | null) => {
    setViewedRunId(targetRunId ?? activeRun?.id ?? null);
    setLogsDrawerOpen(true);
  };

  const logContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [activityLog]);

  const togglePortal = (portal: string) => {
    setPortals((prev) =>
      prev.includes(portal) ? prev.filter((p) => p !== portal) : [...prev, portal]
    );
  };

  const toggleCompanySizeTier = (tier: CompanySizeTier) => {
    setCompanySizeTiers((prev) => {
      if (prev.includes(tier)) {
        if (prev.length === 1) return prev;
        return prev.filter((t) => t !== tier);
      }
      return [...prev, tier];
    });
  };

  const handleRunDiscovery = async (forceRefresh = false) => {
    setErrorMsg(null);
    setIsCachedHit(false);

    if (!industryDomain || locations.length === 0 || portals.length === 0) {
      setErrorMsg(
        "Select an Industry Domain, at least one Location, and at least one Job Portal to run discovery."
      );
      return;
    }

    if (dateFilterType === "CUSTOM_RANGE" && !customStartDate) {
      setErrorMsg("Please choose a From date for Custom Date Range.");
      return;
    }

    const perPortal = Math.max(1, Math.ceil(100 / portals.length));
    resetActivity(
      `Submitting ${dateFilterType.replace(/_/g, " ")} scan (100 Leads / Run — ${perPortal}/portal across ${portals.join(", ")})...`
    );

    try {
      const res = await fetch("/api/discovery/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          industryDomain,
          targetRoles,
          locations,
          portals,
          companySizeTiers,
          excludeConsultancies,
          dateFilterType,
          customStartDate:
            dateFilterType === "CUSTOM_RANGE" ? customStartDate : null,
          customEndDate:
            dateFilterType === "CUSTOM_RANGE" && customEndDate
              ? customEndDate
              : null,
          maxChargeUsd: 1.0,
          forceRefresh,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 429 || data.code === "DAILY_QUOTA_EXCEEDED") {
          throw new Error(
            data.error ||
              "Daily API credit limit reached (5 credits required per scrape run)."
          );
        }
        throw new Error(data.error || "Failed to start discovery run.");
      }

      if (onQuotaUpdated) void onQuotaUpdated();

      const run = data.searchRun as SearchRunDTO;
      startTrackingRun(run);

      if (data.cached) {
        setIsCachedHit(true);
        appendActivity(
          "Loaded cached results from matching search run within last 6 hours (0 credits charged)."
        );
        await onDiscoveryCompleted(run.dateFilterType);
        return;
      }

      appendActivity(
        `Run ${run.id.slice(0, 8)} queued via ${data.queuedVia ?? "worker"}. Live progress persists across tabs...`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to run discovery."
      );
    }
  };

  const missingKeys: string[] = [];
  if (!apifyConfigured) missingKeys.push("APIFY_API_TOKEN");
  if (!geminiConfigured) missingKeys.push("GEMINI_API_KEY");

  const activeIdx = activeRun
    ? PIPELINE_STEPS.findIndex((s) => s.key === activeRun.status)
    : -1;
  const isCompleted = activeRun?.status === "COMPLETED";
  const isCancelled = activeRun?.status === "CANCELLED";
  const progressPercent = activeRun?.progressPercent ?? (isRunning ? 10 : 0);
  const currentGenericStage = activeRun
    ? resolveGenericStage(activeRun)
    : isRunning
    ? "Initializing search..."
    : "";
  const activeGenericStepIdx = isCompleted
    ? USER_PROGRESS_STEPS.length - 1
    : USER_PROGRESS_STEPS.findIndex((s) => s.label === currentGenericStage);
  const perPortalShare =
    portals.length > 0
      ? Math.max(1, Math.ceil(targetLeadsPerRun / portals.length))
      : targetLeadsPerPortal;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100">
            <Radar className="h-5 w-5" />
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <h2 className="text-base font-semibold text-slate-900">
              Run Production Lead Discovery
            </h2>
            {isAdmin && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 border border-indigo-200">
                <Sparkles className="h-3 w-3" />
                {targetLeadsPerRun} Leads / Run
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100">
            <input
              type="checkbox"
              checked={excludeConsultancies}
              onChange={(e) => setExcludeConsultancies(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Exclude Consultancies
          </label>

          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
            <span className="text-slate-500">Credits:</span>
            <span
              className={cn(
                "font-mono font-semibold",
                dailyApiLimit < 0
                  ? "text-indigo-700"
                  : (remainingCredits ?? 0) < 5
                  ? "text-rose-700"
                  : "text-emerald-700"
              )}
            >
              {dailyApiLimit < 0
                ? "Unlimited"
                : `${remainingCredits ?? 0}/${dailyApiLimit}`}
            </span>
            <span className="text-[11px] text-slate-400">(5/run)</span>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => openLogsForRun(activeRun?.id)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 shadow-sm transition"
              title="Inspect Run History & Live Execution Logs"
            >
              <History className="h-3.5 w-3.5 text-slate-500" />
              Run Logs
            </button>
          )}

          {isRunning && activeRun ? (
            <button
              type="button"
              disabled={isCancelling}
              onClick={() => void cancelActiveRun(activeRun.id)}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-sm transition",
                isCancelling
                  ? "border-rose-300 bg-rose-100 text-rose-500 cursor-not-allowed"
                  : "border-rose-600 bg-rose-600 text-white hover:bg-rose-700 active:bg-rose-800"
              )}
            >
              {isCancelling ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Cancelling...
                </>
              ) : (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Cancel Run
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleRunDiscovery(false)}
              disabled={dailyApiLimit >= 0 && (remainingCredits ?? 0) < 5}
              className={cn(
                "inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition",
                dailyApiLimit >= 0 && (remainingCredits ?? 0) < 5
                  ? "bg-indigo-400 cursor-not-allowed"
                  : "bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800"
              )}
            >
              <Sparkles className="h-4 w-4" />
              Discover &amp; Enrich Leads
            </button>
          )}
        </div>
      </div>

      {isAdmin && missingKeys.length > 0 && (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <span className="font-semibold">
              Optional integration keys missing ({missingKeys.join(", ")}).
            </span>{" "}
            Pipeline runs gracefully with fallbacks, and seeded leads are ready
            to inspect below. Add missing keys to{" "}
            <code className="font-mono">.env</code> / Coolify for full live
            extraction and enrichment.
          </div>
        </div>
      )}

      {/* Search Inputs + Portals */}
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-3 space-y-1.5">
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Industry Domain
          </label>
          <select
            value={industryDomain}
            onChange={(e) => setIndustryDomain(e.target.value)}
            aria-label="Industry Domain"
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
          >
            {CANONICAL_INDUSTRY_DOMAINS.map((domain) => (
              <option key={domain} value={domain}>
                {domain}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-slate-500">
            Categorizes newly found companies by sector.
          </p>
        </div>

        <div className="lg:col-span-3">
          <ChipInput
            label="Role / Keywords (Optional)"
            values={targetRoles}
            onChange={setTargetRoles}
            placeholder="e.g. React, Plant Head"
            suggestions={["React Developer", "Sales Manager", "Plant Head", "HR Manager"]}
          />
        </div>

        <div className="lg:col-span-3">
          <ChipInput
            label="Target Cities / Clusters"
            values={locations}
            onChange={setLocations}
            placeholder="e.g. Chennai, Coimbatore, Hosur"
            suggestions={["Coimbatore", "Hosur", "Bengaluru", "Hyderabad", "Pune"]}
          />
        </div>

        <div className="lg:col-span-3 space-y-1.5">
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Job Portals ({portals.length} selected)
          </label>
          <div className="grid grid-cols-2 gap-2">
            {PORTAL_OPTIONS.map((portal) => {
              const checked = portals.includes(portal);
              return (
                <button
                  key={portal}
                  type="button"
                  onClick={() => togglePortal(portal)}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium transition text-left",
                    checked
                      ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  <span
                    className={cn(
                      "h-3.5 w-3.5 rounded border flex items-center justify-center text-[10px]",
                      checked
                        ? "border-indigo-600 bg-indigo-600 text-white"
                        : "border-slate-300 bg-white"
                    )}
                  >
                    {checked ? "✓" : ""}
                  </span>
                  {portal}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Company Size Selector (Search-Time) */}
      <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            Company Size Filter ({companySizeTiers.length} selected)
          </label>
          <span className="text-[11px] text-slate-500">
            Large / Enterprise (3,000+) is unchecked by default for SME focus
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {COMPANY_SIZE_TIER_SPECS.map((tier) => {
            const checked = companySizeTiers.includes(tier.id);
            return (
              <button
                key={tier.id}
                type="button"
                onClick={() => toggleCompanySizeTier(tier.id)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition",
                  checked
                    ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                    : "border-slate-200 bg-slate-50/60 text-slate-600 hover:bg-slate-100"
                )}
              >
                <span
                  className={cn(
                    "h-3.5 w-3.5 rounded border flex items-center justify-center text-[10px]",
                    checked
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-300 bg-white"
                  )}
                >
                  {checked ? "✓" : ""}
                </span>
                <span>{tier.label}</span>
                <span className="font-mono text-[10px] opacity-75">
                  ({tier.rangeLabel})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Date Posted Timeframe + Fixed 100 Leads / Run INR Cap */}
      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/80 p-3 flex flex-wrap items-end gap-4">
        <div className="space-y-1">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
            <Calendar className="h-3.5 w-3.5 text-indigo-600" />
            Date Posted Window
          </label>
          <div className="flex flex-wrap gap-1.5">
            {DATE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDateFilterType(opt.value)}
                className={cn(
                  "rounded-md border px-2.5 py-1.5 text-xs font-medium transition",
                  dateFilterType === opt.value
                    ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {dateFilterType === "CUSTOM_RANGE" && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                From Date
              </label>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                To Date
              </label>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="ml-auto space-y-1 text-right">
            <div className="flex items-center justify-end gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              <IndianRupee className="h-3.5 w-3.5 text-emerald-600" />
              Batch Target &amp; Budget Cap
            </div>
            <div className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800">
              <span>{targetLeadsPerRun} Leads / Run</span>
              <span className="text-slate-300">•</span>
              <span className="font-normal text-slate-600">
                {perPortalShare}/portal ({formatInrFromUsd(1.0)} cap)
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Live Progress Bar + Role-Based Execution View */}
      {(isRunning || activeRun || errorMsg) && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                {isRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                ) : isCancelled ? (
                  <XCircle className="h-3.5 w-3.5 text-amber-600" />
                ) : errorMsg ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>
                  {isCancelling
                    ? "Cancelling run..."
                    : isAdmin
                    ? errorMsg ||
                      activeRun?.statusMessage ||
                      "Initializing search run..."
                    : errorMsg || currentGenericStage || "Initializing search..."}
                </span>
                {isCachedHit && (
                  <button
                    type="button"
                    onClick={() => void handleRunDiscovery(true)}
                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Force Fresh Scan
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-slate-600">
                {activeRun?.companySizeTiers &&
                  activeRun.companySizeTiers.length > 0 && (
                    <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-sans text-[10px] font-medium text-indigo-700">
                      Sizes:{" "}
                      {formatCompanySizeTierSummary(activeRun.companySizeTiers)}
                    </span>
                  )}
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-slate-400" />
                  {formatElapsed(elapsedSec)}
                </span>
                <span
                  className={cn(
                    "font-semibold",
                    isCancelled
                      ? "text-amber-700"
                      : errorMsg
                      ? "text-rose-700"
                      : "text-indigo-700"
                  )}
                >
                  {isCancelled
                    ? "Cancelled"
                    : errorMsg
                    ? "Failed"
                    : `${progressPercent}%`}
                </span>
                {isAdmin && activeRun && (
                  <button
                    type="button"
                    onClick={() => openLogsForRun(activeRun.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 font-sans text-[11px] font-semibold text-slate-700 hover:bg-slate-100 shadow-xs transition"
                  >
                    <Terminal className="h-3 w-3 text-indigo-600" />
                    View Live Logs
                  </button>
                )}
              </div>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500 ease-out",
                  isCancelled
                    ? "bg-amber-500"
                    : errorMsg
                    ? "bg-rose-500"
                    : isCompleted
                    ? "bg-emerald-500"
                    : "bg-indigo-600 animate-pulse"
                )}
                style={{ width: `${Math.max(4, progressPercent)}%` }}
              />
            </div>
          </div>

          {isAdmin ? (
            <>
              {/* Admin 4-Stage Stepper */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {PIPELINE_STEPS.map((step, idx) => {
                  const done =
                    isCompleted || (activeIdx !== -1 && idx < activeIdx);
                  const current =
                    !isCompleted &&
                    !isCancelled &&
                    !errorMsg &&
                    activeRun?.status === step.key;

                  return (
                    <div
                      key={step.key}
                      className={cn(
                        "flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs font-medium transition",
                        done
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : current
                          ? "border-indigo-300 bg-white text-indigo-700 shadow-sm"
                          : "border-slate-200 bg-white/60 text-slate-400"
                      )}
                    >
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                      ) : current ? (
                        <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
                      ) : (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-slate-300 text-[10px]">
                          {idx + 1}
                        </span>
                      )}
                      <span className="truncate">{step.label}</span>
                    </div>
                  );
                })}
              </div>

              {activeRun && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600">
                  <span>
                    Run ID: {activeRun.id.slice(0, 8)} • Window:{" "}
                    {activeRun.dateFilterType.replace(/_/g, " ")}
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    <span>Signals: {activeRun.jobsFound}</span>
                    <span>
                      Consultancies filtered: {activeRun.consultanciesFiltered}
                    </span>
                    <span>New companies: {activeRun.companiesUpserted}</span>
                    <span>Enriched: {activeRun.companiesEnriched}</span>
                  </div>
                </div>
              )}

              {activityLog.length > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-900 p-3 text-slate-200">
                  <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <Activity className="h-3 w-3 text-emerald-400" />
                      Background Worker Activity
                    </span>
                    <span>BullMQ + Redis</span>
                  </div>
                  <div
                    ref={logContainerRef}
                    className="max-h-28 space-y-1 overflow-y-auto font-mono text-[11px]"
                  >
                    {activityLog.map((entry) => (
                      <div key={entry.id} className="flex items-start gap-2">
                        <span className="shrink-0 text-slate-500">
                          [{entry.time}]
                        </span>
                        <span className="text-slate-100">{entry.text}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {activeRun && activeRun.warnings.length > 0 && (
                <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                  {activeRun.warnings.map((w, idx) => (
                    <div key={idx}>• {w}</div>
                  ))}
                </div>
              )}
            </>
          ) : (
            /* Non-Admin Generic 6-Step Progress View (zero provider/cost telemetry) */
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                {USER_PROGRESS_STEPS.map((step, idx) => {
                  const done =
                    isCompleted ||
                    (!isCancelled &&
                      activeGenericStepIdx !== -1 &&
                      idx < activeGenericStepIdx);
                  const current =
                    !isCompleted &&
                    !isCancelled &&
                    !errorMsg &&
                    (activeGenericStepIdx === idx ||
                      (activeGenericStepIdx === -1 && idx === 0));

                  return (
                    <div
                      key={step.label}
                      className={cn(
                        "flex items-center gap-2 rounded-md border px-2.5 py-2 text-[11px] font-medium transition",
                        done
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : current
                          ? "border-indigo-300 bg-white text-indigo-700 shadow-sm"
                          : "border-slate-200 bg-white/60 text-slate-400"
                      )}
                    >
                      {done ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      ) : current ? (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600" />
                      ) : (
                        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-slate-300 text-[9px]">
                          {idx + 1}
                        </span>
                      )}
                      <span className="truncate">{step.label}</span>
                    </div>
                  );
                })}
              </div>

              {activeRun && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                  <span>
                    Stage:{" "}
                    <strong className="text-slate-800">
                      {isCancelled ? "Cancelled" : currentGenericStage}
                    </strong>
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    <span>New companies: {activeRun.companiesUpserted}</span>
                    <span>Enriched: {activeRun.companiesEnriched}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {isAdmin && (
        <ExecutionLogsDrawer
          isOpen={logsDrawerOpen}
          runId={viewedRunId}
          initialRun={activeRun && viewedRunId === activeRun.id ? activeRun : null}
          onClose={() => setLogsDrawerOpen(false)}
          onSelectRunId={(id) => setViewedRunId(id)}
        />
      )}
    </section>
  );
}
