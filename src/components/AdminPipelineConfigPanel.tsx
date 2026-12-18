"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Save,
  Shield,
  Sliders,
} from "lucide-react";
import { cn, formatRelativeDate } from "@/lib/utils";

interface PerActorRawLimitState {
  linkedin: number;
  naukri: number;
  indeed: number;
  shine: number;
  linkedinProfileEnricher: number;
}

interface PipelineConfigState {
  targetLeadsPerRun: number;
  targetLeadsPerPortal: number;
  perActorRawLimit: PerActorRawLimitState;
  enableGoogleMapsPhoneFallback: boolean;
  googleMapsMaxLookupsPerRun: number;
  enableHarvestDecisionMakerFallback: boolean;
  harvestMaxCompaniesPerRun: number;
  apifyConfigured?: boolean;
  contactOutConfigured?: boolean;
  signalHireConfigured?: boolean;
  hunterConfigured?: boolean;
  serperConfigured?: boolean;
  getProspectConfigured?: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

const DEFAULT_STATE: PipelineConfigState = {
  targetLeadsPerRun: 40,
  targetLeadsPerPortal: 10,
  perActorRawLimit: {
    linkedin: 30,
    naukri: 30,
    indeed: 30,
    shine: 30,
    linkedinProfileEnricher: 10,
  },
  enableGoogleMapsPhoneFallback: true,
  googleMapsMaxLookupsPerRun: 15,
  enableHarvestDecisionMakerFallback: true,
  harvestMaxCompaniesPerRun: 10,
  apifyConfigured: false,
  contactOutConfigured: false,
  signalHireConfigured: false,
  hunterConfigured: false,
  serperConfigured: false,
  getProspectConfigured: false,
  updatedBy: null,
  updatedAt: null,
};

export function AdminPipelineConfigPanel() {
  const [config, setConfig] = useState<PipelineConfigState>(DEFAULT_STATE);
  const [apifyTokenInput, setApifyTokenInput] = useState("");
  const [contactOutKeyInput, setContactOutKeyInput] = useState("");
  const [signalHireKeyInput, setSignalHireKeyInput] = useState("");
  const [hunterKeyInput, setHunterKeyInput] = useState("");
  const [serperKeyInput, setSerperKeyInput] = useState("");
  const [getProspectKeyInput, setGetProspectKeyInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings");
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Failed to load pipeline rate limit settings.",
        });
        return;
      }
      if (data.pipelineConfig) {
        setConfig(data.pipelineConfig);
      }
    } catch {
      setNotice({
        type: "error",
        text: "Network error while loading pipeline rate limit settings.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const updateNumberField = (
    field: "targetLeadsPerRun" | "targetLeadsPerPortal",
    value: string
  ) => {
    const parsed = Number.parseInt(value, 10);
    setConfig((prev) => ({
      ...prev,
      [field]: Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
    }));
  };

  const updateActorLimit = (
    actorKey: keyof PerActorRawLimitState,
    value: string
  ) => {
    const parsed = Number.parseInt(value, 10);
    setConfig((prev) => ({
      ...prev,
      perActorRawLimit: {
        ...prev.perActorRawLimit,
        [actorKey]: Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
      },
    }));
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pipelineConfig: {
            targetLeadsPerRun: config.targetLeadsPerRun,
            targetLeadsPerPortal: config.targetLeadsPerPortal,
            perActorRawLimit: config.perActorRawLimit,
            enableGoogleMapsPhoneFallback: config.enableGoogleMapsPhoneFallback,
            googleMapsMaxLookupsPerRun: config.googleMapsMaxLookupsPerRun,
            enableHarvestDecisionMakerFallback:
              config.enableHarvestDecisionMakerFallback,
            harvestMaxCompaniesPerRun: config.harvestMaxCompaniesPerRun,
            ...(apifyTokenInput.trim()
              ? { apifyApiToken: apifyTokenInput.trim() }
              : {}),
            ...(contactOutKeyInput.trim()
              ? { contactOutApiKey: contactOutKeyInput.trim() }
              : {}),
            ...(signalHireKeyInput.trim()
              ? { signalHireApiKey: signalHireKeyInput.trim() }
              : {}),
            ...(hunterKeyInput.trim()
              ? { hunterApiKey: hunterKeyInput.trim() }
              : {}),
            ...(serperKeyInput.trim()
              ? { serperApiKey: serperKeyInput.trim() }
              : {}),
            ...(getProspectKeyInput.trim()
              ? { getProspectApiKey: getProspectKeyInput.trim() }
              : {}),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Failed to save pipeline rate limits.",
        });
        return;
      }
      if (data.pipelineConfig) {
        setConfig(data.pipelineConfig);
      }
      setApifyTokenInput("");
      setContactOutKeyInput("");
      setSignalHireKeyInput("");
      setHunterKeyInput("");
      setSerperKeyInput("");
      setGetProspectKeyInput("");
      setNotice({
        type: "success",
        text: `Saved pipeline limits: ${data.pipelineConfig?.targetLeadsPerRun ?? config.targetLeadsPerRun} net-new leads/run, ${data.pipelineConfig?.targetLeadsPerPortal ?? config.targetLeadsPerPortal}/portal.`,
      });
    } catch {
      setNotice({
        type: "error",
        text: "Network error while saving pipeline limits.",
      });
    } finally {
      setSaving(false);
    }
  };

  const actorInputs: Array<{
    key: keyof PerActorRawLimitState;
    label: string;
    actorId: string;
    hint: string;
  }> = [
    {
      key: "linkedin",
      label: "LinkedIn Raw Scrape Limit",
      actorId: "curious_coder/linkedin-jobs-scraper",
      hint: "Default: 30 raw results (split across 2 Boolean URLs, timeout 300s)",
    },
    {
      key: "naukri",
      label: "Naukri Raw Scrape Limit",
      actorId: "epicscrapers/naukri-scraper",
      hint: "Default: 30 raw results (split across 2 parallel role queries)",
    },
    {
      key: "indeed",
      label: "Indeed Raw Scrape Limit",
      actorId: "misceres/indeed-scraper",
      hint: "Default: 30 raw results",
    },
    {
      key: "shine",
      label: "Shine Raw Scrape Limit",
      actorId: "dp862/india-jobs-suite",
      hint: "Default: 30 raw results",
    },
  ];

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-indigo-100 bg-indigo-50 text-indigo-600">
            <Sliders className="h-5 w-5" />
          </div>
          <div>
            <h2
              id="pipeline-limits-heading"
              className="text-sm font-bold text-slate-900"
            >
              Pipeline Lead Targets &amp; Per-Actor Rate Limits (Admin Only)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Controls net-new company caps and Apify raw oversampling per portal. Applied dynamically at the start of every SearchRun.
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          <Shield className="h-3.5 w-3.5" />
          Target: <span className="font-mono">{config.targetLeadsPerRun}</span>/run
        </div>
      </div>

      {notice && (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          aria-live="polite"
          className={cn(
            "flex items-center gap-2 rounded-lg border px-4 py-3 text-xs font-medium",
            notice.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-800"
          )}
        >
          {notice.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {loading ? (
        <div className="py-8 text-center text-xs text-slate-500">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
          Loading pipeline rate limit configuration...
        </div>
      ) : (
        <form
          onSubmit={handleSave}
          aria-labelledby="pipeline-limits-heading"
          className="space-y-5"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-1.5">
              <label
                htmlFor="targetLeadsPerRun"
                className="block text-xs font-semibold text-slate-800"
              >
                Target Net-New Leads per Run
              </label>
              <input
                id="targetLeadsPerRun"
                type="number"
                min={1}
                max={500}
                value={config.targetLeadsPerRun}
                onChange={(e) =>
                  updateNumberField("targetLeadsPerRun", e.target.value)
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500">
                Default: 40 (e.g., 10 net-new direct employers × 4 portals).
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-1.5">
              <label
                htmlFor="targetLeadsPerPortal"
                className="block text-xs font-semibold text-slate-800"
              >
                Target Leads per Portal
              </label>
              <input
                id="targetLeadsPerPortal"
                type="number"
                min={1}
                max={250}
                value={config.targetLeadsPerPortal}
                onChange={(e) =>
                  updateNumberField("targetLeadsPerPortal", e.target.value)
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
              <p className="text-[11px] text-slate-500">
                Default: 10 qualified companies per selected job portal.
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <label
                  htmlFor="apify-api-token"
                  className="text-xs font-semibold text-slate-900"
                >
                  Apify API Token (Core Scrapers)
                </label>
                <p className="text-[10px] text-slate-500">
                  Powers LinkedIn, Naukri, Indeed, Shine, Google Maps, and HarvestAPI Actors (overrides APIFY_API_TOKEN env var).
                </p>
              </div>
              <span
                className={cn(
                  "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                  config.apifyConfigured
                    ? "bg-emerald-100 text-emerald-800"
                    : "bg-slate-200 text-slate-600"
                )}
              >
                {config.apifyConfigured ? "Configured" : "Not Set"}
              </span>
            </div>
            <input
              id="apify-api-token"
              type="password"
              value={apifyTokenInput}
              onChange={(e) => setApifyTokenInput(e.target.value)}
              placeholder={
                config.apifyConfigured
                  ? "•••••••••••• (leave blank to keep existing)"
                  : "Paste Apify API token (apify_api_...)..."
              }
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Per-Actor Raw Scrape / Rate Limit
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {actorInputs.map((item) => (
                <div
                  key={item.key}
                  className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-1.5"
                >
                  <label
                    htmlFor={`actor-${item.key}`}
                    className="block text-xs font-semibold text-slate-900"
                  >
                    {item.label}
                  </label>
                  <div className="font-mono text-[10px] text-indigo-700 truncate">
                    {item.actorId}
                  </div>
                  <input
                    id={`actor-${item.key}`}
                    type="number"
                    min={1}
                    max={item.key === "linkedinProfileEnricher" ? 100 : 500}
                    value={config.perActorRawLimit[item.key]}
                    onChange={(e) => updateActorLimit(item.key, e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:bg-white focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-500 leading-snug">
                    {item.hint}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Gated Tier-2 Fallback Enrichers (Cost-Controlled)
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Google Maps Phone Fallback
                    </div>
                    <div className="font-mono text-[10px] text-indigo-700">
                      compass/crawler-google-places
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={config.enableGoogleMapsPhoneFallback}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          enableGoogleMapsPhoneFallback: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Enabled
                  </label>
                </div>
                <div>
                  <label
                    htmlFor="maps-max-lookups"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    Max Lookups Per Run (Default: 15)
                  </label>
                  <input
                    id="maps-max-lookups"
                    type="number"
                    min={1}
                    max={100}
                    value={config.googleMapsMaxLookupsPerRun}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      setConfig((prev) => ({
                        ...prev,
                        googleMapsMaxLookupsPerRun:
                          Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
                      }));
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <p className="text-[10px] text-slate-500">
                  Runs only for qualified leads missing a valid Indian phone
                  after Website/MX + Gemini Search (reviews/images disabled).
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      HarvestAPI LinkedIn Decision-Maker Fallback
                    </div>
                    <div className="font-mono text-[10px] text-indigo-700">
                      harvestapi/linkedin-company-employees (No Cookies)
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-slate-700">
                    <input
                      type="checkbox"
                      checked={config.enableHarvestDecisionMakerFallback}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          enableHarvestDecisionMakerFallback: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    Enabled
                  </label>
                </div>
                <div>
                  <label
                    htmlFor="harvest-max-companies"
                    className="block text-[11px] font-medium text-slate-600"
                  >
                    Max Companies Per Run (Default: 10)
                  </label>
                  <input
                    id="harvest-max-companies"
                    type="number"
                    min={1}
                    max={100}
                    value={config.harvestMaxCompaniesPerRun}
                    onChange={(e) => {
                      const parsed = Number.parseInt(e.target.value, 10);
                      setConfig((prev) => ({
                        ...prev,
                        harvestMaxCompaniesPerRun:
                          Number.isFinite(parsed) && parsed > 0 ? parsed : 1,
                      }));
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <p className="text-[10px] text-slate-500">
                  Runs only when a company has a LinkedIn company URL and no
                  verified CEO/Founder/Owner/HR Head yet (max 3 profiles/company).
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              On-Demand Verification Providers (Per-Lead Buttons)
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="contactout-api-key"
                    className="text-xs font-semibold text-slate-900"
                  >
                    ContactOut API Token
                  </label>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      config.contactOutConfigured
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                    )}
                  >
                    {config.contactOutConfigured ? "Configured" : "Not Set"}
                  </span>
                </div>
                <input
                  id="contactout-api-key"
                  type="password"
                  value={contactOutKeyInput}
                  onChange={(e) => setContactOutKeyInput(e.target.value)}
                  placeholder={
                    config.contactOutConfigured
                      ? "•••••••••••• (leave blank to keep existing)"
                      : "Paste ContactOut API token..."
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="signalhire-api-key"
                    className="text-xs font-semibold text-slate-900"
                  >
                    SignalHire API Key
                  </label>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      config.signalHireConfigured
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                    )}
                  >
                    {config.signalHireConfigured ? "Configured" : "Not Set"}
                  </span>
                </div>
                <input
                  id="signalhire-api-key"
                  type="password"
                  value={signalHireKeyInput}
                  onChange={(e) => setSignalHireKeyInput(e.target.value)}
                  placeholder={
                    config.signalHireConfigured
                      ? "•••••••••••• (leave blank to keep existing)"
                      : "Paste SignalHire API key..."
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="hunter-api-key"
                    className="text-xs font-semibold text-slate-900"
                  >
                    Hunter.io API Key
                  </label>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      config.hunterConfigured
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                    )}
                  >
                    {config.hunterConfigured ? "Configured" : "Not Set"}
                  </span>
                </div>
                <input
                  id="hunter-api-key"
                  type="password"
                  value={hunterKeyInput}
                  onChange={(e) => setHunterKeyInput(e.target.value)}
                  placeholder={
                    config.hunterConfigured
                      ? "•••••••••••• (leave blank to keep existing)"
                      : "Paste Hunter.io API key..."
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="serper-api-key"
                    className="text-xs font-semibold text-slate-900"
                  >
                    Serper.dev API Key
                  </label>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      config.serperConfigured
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                    )}
                  >
                    {config.serperConfigured ? "Configured" : "Not Set"}
                  </span>
                </div>
                <input
                  id="serper-api-key"
                  type="password"
                  value={serperKeyInput}
                  onChange={(e) => setSerperKeyInput(e.target.value)}
                  placeholder={
                    config.serperConfigured
                      ? "•••••••••••• (leave blank to keep existing)"
                      : "Paste Serper.dev API key..."
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="getprospect-api-key"
                    className="text-xs font-semibold text-slate-900"
                  >
                    GetProspect API Key
                  </label>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      config.getProspectConfigured
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                    )}
                  >
                    {config.getProspectConfigured ? "Configured" : "Not Set"}
                  </span>
                </div>
                <input
                  id="getprospect-api-key"
                  type="password"
                  value={getProspectKeyInput}
                  onChange={(e) => setGetProspectKeyInput(e.target.value)}
                  placeholder={
                    config.getProspectConfigured
                      ? "•••••••••••• (leave blank to keep existing)"
                      : "Paste GetProspect API key..."
                  }
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div className="text-xs text-slate-500">
              {config.updatedBy ? (
                <>
                  Last updated by{" "}
                  <span className="font-mono font-medium text-slate-700">
                    {config.updatedBy}
                  </span>{" "}
                  ({formatRelativeDate(config.updatedAt)})
                </>
              ) : (
                "Using defaults: 40 leads/run, 10/portal, 30 raw/scraper."
              )}
            </div>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  Save Settings
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
