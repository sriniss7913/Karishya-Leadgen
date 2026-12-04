"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Radar,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { ChipInput } from "@/components/ChipInput";
import {
  GEMINI_FLASH_MODELS,
  PORTAL_OPTIONS,
  cn,
  type GeminiFlashModelId,
} from "@/lib/utils";

interface DiscoveryPanelProps {
  geminiConfigured: boolean;
  selectedModel: GeminiFlashModelId;
  onModelChange: (model: GeminiFlashModelId) => void;
  onDiscoveryCompleted: () => Promise<void>;
}

type StepKey =
  | "SEARCHING_PORTALS"
  | "FILTERING_CONSULTANCIES"
  | "ENRICHING_CONTACTS"
  | "SCORING_LEADS";

const PIPELINE_STEPS: Array<{ key: StepKey; label: string }> = [
  { key: "SEARCHING_PORTALS", label: "Searching Portals" },
  { key: "FILTERING_CONSULTANCIES", label: "Filtering Consultancies" },
  { key: "ENRICHING_CONTACTS", label: "Enriching HR Contacts" },
  { key: "SCORING_LEADS", label: "Scoring Leads" },
];

interface StreamStats {
  jobsFound: number;
  consultanciesFiltered: number;
  blacklistedSkipped: number;
  companiesUpserted: number;
  companiesEnriched: number;
}

interface ActivityEntry {
  id: string;
  time: string;
  stage: string;
  text: string;
  detail?: string;
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function DiscoveryPanel({
  geminiConfigured,
  selectedModel,
  onModelChange,
  onDiscoveryCompleted,
}: DiscoveryPanelProps) {
  const [targetRoles, setTargetRoles] = useState<string[]>([
    "React Developer",
    "Java Backend",
    "Sales Manager",
  ]);
  const [locations, setLocations] = useState<string[]>([
    "Chennai",
    "Bengaluru",
    "Remote India",
  ]);
  const [portals, setPortals] = useState<string[]>([
    "LinkedIn",
    "Naukri",
    "Shine",
    "Indeed",
  ]);
  const [excludeConsultancies, setExcludeConsultancies] = useState(true);

  const [isRunning, setIsRunning] = useState(false);
  const [activeStage, setActiveStage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [progressPercent, setProgressPercent] = useState<number>(0);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [activePortal, setActivePortal] = useState<string | null>(null);
  const [completedPortals, setCompletedPortals] = useState<string[]>([]);
  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([]);
  const [stats, setStats] = useState<StreamStats | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isRunning]);

  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [activityLog]);

  const appendActivity = (stage: string, text: string, detail?: string) => {
    const time = new Date().toLocaleTimeString("en-IN", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const isHeartbeat = text.includes("elapsed)") || /\(\d+s\)$/.test(text);

    setActivityLog((prev) => {
      if (
        isHeartbeat &&
        prev.length > 0 &&
        prev[prev.length - 1].stage === stage &&
        (prev[prev.length - 1].text.includes("...") ||
          /\(\d+s\)$/.test(prev[prev.length - 1].text))
      ) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...updated[updated.length - 1],
          time,
          text,
          detail,
        };
        return updated;
      }

      if (prev.length > 0 && prev[prev.length - 1].text === text) {
        return prev;
      }

      const next: ActivityEntry[] = [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          time,
          stage,
          text,
          detail,
        },
      ];
      return next.slice(-25);
    });
  };

  const togglePortal = (portal: string) => {
    setPortals((prev) =>
      prev.includes(portal) ? prev.filter((p) => p !== portal) : [...prev, portal]
    );
  };

  const handleRunDiscovery = async () => {
    setErrorMsg(null);
    setWarnings([]);

    if (targetRoles.length === 0 || locations.length === 0 || portals.length === 0) {
      setErrorMsg(
        "Select at least one Job Role, one Location, and one Job Portal to run discovery."
      );
      return;
    }

    setIsRunning(true);
    setActiveStage("SEARCHING_PORTALS");
    setProgressPercent(4);
    setElapsedSec(0);
    setActivePortal(portals[0] ?? null);
    setCompletedPortals([]);
    setActivityLog([]);
    setStatusMessage(`Initializing ${selectedModel} Google Search Grounding agent...`);
    appendActivity(
      "SEARCHING_PORTALS",
      `Starting grounded discovery with ${selectedModel}`,
      `Portals: ${portals.join(", ")} | Roles: ${targetRoles.join(", ")}`
    );
    setStats({
      jobsFound: 0,
      consultanciesFiltered: 0,
      blacklistedSkipped: 0,
      companiesUpserted: 0,
      companiesEnriched: 0,
    });

    try {
      const response = await fetch("/api/discover?stream=true", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify({
          targetRoles,
          locations,
          portals,
          excludeConsultancies,
          model: selectedModel,
        }),
      });

      if (!response.ok || !response.body) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(
          errBody.error || `Discovery request failed (${response.status}).`
        );
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";

        for (const chunk of events) {
          const lines = chunk.split("\n");
          let eventType = "message";
          let dataRaw = "";

          for (const line of lines) {
            if (line.startsWith("event:")) {
              eventType = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              dataRaw += line.slice(5).trim();
            }
          }

          if (!dataRaw) continue;
          const payload = JSON.parse(dataRaw);

          if (eventType === "progress") {
            setActiveStage(payload.stage);
            setStatusMessage(payload.message ?? "");
            if (typeof payload.progressPercent === "number") {
              setProgressPercent((prev) =>
                Math.max(prev, Math.min(100, payload.progressPercent))
              );
            }
            if (payload.portal) {
              setActivePortal(payload.portal);
              if (
                payload.stage === "FILTERING_CONSULTANCIES" &&
                typeof payload.message === "string" &&
                payload.message.includes("complete:")
              ) {
                setCompletedPortals((prev) =>
                  prev.includes(payload.portal) ? prev : [...prev, payload.portal]
                );
              }
            }
            if (payload.stage === "ENRICHING_CONTACTS") {
              setCompletedPortals(portals);
              setActivePortal(null);
            }
            if (payload.stats) {
              setStats(payload.stats);
            }
            if (payload.message) {
              appendActivity(payload.stage, payload.message, payload.detail);
            }
            if (payload.refreshInbox) {
              void onDiscoveryCompleted();
            }
          } else if (eventType === "done") {
            setActiveStage("COMPLETED");
            setProgressPercent(100);
            setCompletedPortals(portals);
            setActivePortal(null);
            setStats({
              jobsFound: payload.jobsFound ?? 0,
              consultanciesFiltered: payload.consultanciesFiltered ?? 0,
              blacklistedSkipped: payload.blacklistedSkipped ?? 0,
              companiesUpserted: payload.companiesUpserted ?? 0,
              companiesEnriched: payload.companiesEnriched ?? 0,
            });
            if (Array.isArray(payload.warnings) && payload.warnings.length > 0) {
              setWarnings(payload.warnings);
            }
            await onDiscoveryCompleted();
          } else if (eventType === "error") {
            throw new Error(payload.error || "Discovery pipeline error.");
          }
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to run lead discovery."
      );
      setActiveStage("ERROR");
    } finally {
      setIsRunning(false);
    }
  };

  const activeIdx = PIPELINE_STEPS.findIndex((s) => s.key === activeStage);
  const isCompleted = activeStage === "COMPLETED";

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100">
            <Radar className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                Run Live Lead Discovery
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 border border-indigo-200">
                <Sparkles className="h-3 w-3" />
                {selectedModel} Grounded
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Queries indexed job postings via Google Search, filters out rival
              staffing consultancies, and enriches HR decision-makers.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Model
            </span>
            <select
              value={selectedModel}
              onChange={(e) => onModelChange(e.target.value as GeminiFlashModelId)}
              disabled={isRunning}
              aria-label="Gemini Flash Model"
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none disabled:opacity-60"
            >
              {GEMINI_FLASH_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100">
            <input
              type="checkbox"
              checked={excludeConsultancies}
              onChange={(e) => setExcludeConsultancies(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Exclude Recruitment Consultancies
          </label>

          <button
            type="button"
            onClick={handleRunDiscovery}
            disabled={isRunning}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition",
              isRunning
                ? "bg-indigo-400 cursor-not-allowed"
                : "bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800"
            )}
          >
            {isRunning ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Discovering & Enriching...
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                Discover & Enrich Leads
              </>
            )}
          </button>
        </div>
      </div>

      {!geminiConfigured && (
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <span className="font-semibold">GEMINI_API_KEY is not configured.</span>{" "}
            Sample seeded leads are ready to explore below. Add your{" "}
            <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
              GEMINI_API_KEY
            </code>{" "}
            to <code className="font-mono">.env</code> to run live grounded discovery.
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <ChipInput
            label="Target Job Roles"
            values={targetRoles}
            onChange={setTargetRoles}
            placeholder="e.g. React Developer, Java Backend"
            suggestions={[
              "Node.js Developer",
              "DevOps Engineer",
              "Data Engineer",
              "Product Manager",
            ]}
          />
        </div>

        <div className="lg:col-span-4">
          <ChipInput
            label="Target Locations"
            values={locations}
            onChange={setLocations}
            placeholder="e.g. Chennai, Bengaluru"
            suggestions={["Hyderabad", "Pune", "Mumbai", "Delhi NCR"]}
          />
        </div>

        <div className="lg:col-span-3 space-y-1.5">
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Job Portals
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

      {/* Live Step-by-Step Pipeline Progress + Progress Bar + Activity Log */}
      {(isRunning || activeStage === "COMPLETED" || errorMsg) && (
        <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          {/* Top Progress Bar Header */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                {isRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                ) : errorMsg ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-600" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                )}
                <span>{errorMsg || statusMessage}</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-slate-400" />
                  {formatElapsed(elapsedSec)}
                </span>
                <span className="font-semibold text-indigo-700">
                  {errorMsg ? "Stopped" : `${progressPercent}%`}
                </span>
              </div>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
              <div
                className={cn(
                  "h-full rounded-full transition-all duration-500 ease-out",
                  errorMsg
                    ? "bg-rose-500"
                    : isCompleted
                    ? "bg-emerald-500"
                    : "bg-indigo-600 animate-pulse"
                )}
                style={{ width: `${Math.max(4, progressPercent)}%` }}
              />
            </div>
          </div>

          {/* 4-Stage Stepper */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PIPELINE_STEPS.map((step, idx) => {
              const done =
                isCompleted || (activeIdx !== -1 && idx < activeIdx);
              const current = !isCompleted && !errorMsg && activeStage === step.key;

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

          {/* Portal-by-Portal Status & Live Metrics */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500 mr-1">
                Portals:
              </span>
              {portals.map((p) => {
                const isPortalDone = isCompleted || completedPortals.includes(p);
                const isPortalActive = isRunning && !isPortalDone && activePortal === p;
                return (
                  <span
                    key={p}
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                      isPortalDone
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : isPortalActive
                        ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                        : "border-slate-200 bg-white text-slate-400"
                    )}
                  >
                    {isPortalDone ? (
                      <CheckCircle2 className="h-3 w-3" />
                    ) : isPortalActive ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : null}
                    {p}
                  </span>
                );
              })}
            </div>

            {stats && (
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-600">
                <span>Signals: {stats.jobsFound}</span>
                <span>Consultancies filtered: {stats.consultanciesFiltered}</span>
                <span>New companies: {stats.companiesUpserted}</span>
                <span>Enriched: {stats.companiesEnriched}</span>
              </div>
            )}
          </div>

          {/* Live Background Activity Feed */}
          {activityLog.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-900 p-3 text-slate-200">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <Activity className="h-3 w-3 text-emerald-400" />
                  Background Pipeline Activity
                </span>
                <span>{selectedModel}</span>
              </div>
              <div
                ref={logContainerRef}
                className="max-h-32 space-y-1 overflow-y-auto font-mono text-[11px] leading-relaxed"
              >
                {activityLog.map((entry) => (
                  <div key={entry.id} className="flex items-start gap-2">
                    <span className="shrink-0 text-slate-500">[{entry.time}]</span>
                    <div className="min-w-0">
                      <span className="text-slate-100">{entry.text}</span>
                      {entry.detail && (
                        <span className="ml-2 text-slate-400">— {entry.detail}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
              {warnings.map((w, idx) => (
                <div key={idx}>• {w}</div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
