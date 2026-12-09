"use client";

import React, { useState } from "react";
import {
  Ban,
  CalendarClock,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type {
  CompanyLeadDTO,
  DateFilterType,
  SearchCampaignDTO,
} from "@/types/leads";
import { ChipInput } from "@/components/ChipInput";
import { PortalBadge } from "@/components/PortalBadge";
import {
  CANONICAL_INDUSTRY_DOMAINS,
  DEFAULT_INDUSTRY_DOMAIN,
} from "@/lib/industryDomains";
import { PORTAL_OPTIONS, cn, formatRelativeDate } from "@/lib/utils";

interface CampaignsBlacklistManagerProps {
  campaigns: SearchCampaignDTO[];
  blacklistedLeads: CompanyLeadDTO[];
  onRefresh: () => Promise<void>;
  onQuotaUpdated?: () => Promise<void>;
}

export function CampaignsBlacklistManager({
  campaigns,
  blacklistedLeads,
  onRefresh,
  onQuotaUpdated,
}: CampaignsBlacklistManagerProps) {
  const [name, setName] = useState("");
  const [industryDomain, setIndustryDomain] = useState<string>(
    DEFAULT_INDUSTRY_DOMAIN
  );
  const [locations, setLocations] = useState<string[]>([
    "Chennai",
    "Bengaluru",
  ]);
  const [portals, setPortals] = useState<string[]>([
    "LinkedIn",
    "Naukri",
    "Shine",
    "Indeed",
  ]);
  const [dateFilterType, setDateFilterType] =
    useState<DateFilterType>("PAST_7D");
  const [isActive, setIsActive] = useState(true);

  const [isCreating, setIsCreating] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  const togglePortal = (portal: string) => {
    setPortals((prev) =>
      prev.includes(portal) ? prev.filter((p) => p !== portal) : [...prev, portal]
    );
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setBanner(null);

    if (!name.trim() || !industryDomain || locations.length === 0) {
      setBanner({
        type: "err",
        text: "Provide a campaign name, industry domain, and at least one location.",
      });
      return;
    }

    setIsCreating(true);
    try {
      const res = await fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          industryDomain,
          targetRoles: [],
          locations,
          portals,
          dateFilterType,
          isActive,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create campaign.");
      setName("");
      setBanner({ type: "ok", text: `Campaign "${data.campaign.name}" saved.` });
      await onRefresh();
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to save campaign.",
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleToggleActive = async (c: SearchCampaignDTO) => {
    await fetch(`/api/campaigns/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !c.isActive }),
    });
    await onRefresh();
  };

  const handleRunCampaign = async (c: SearchCampaignDTO) => {
    setRunningId(c.id);
    setBanner(null);
    try {
      const res = await fetch(`/api/campaigns/${c.id}/run`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Campaign run failed.");
      setBanner({
        type: "ok",
        text: `Campaign "${c.name}" queued on BullMQ worker (Run ${String(
          data.searchRunId || ""
        ).slice(0, 8)}). Leads will appear in the Inbox automatically.`,
      });
      await Promise.all([
        onRefresh(),
        onQuotaUpdated ? onQuotaUpdated() : Promise.resolve(),
      ]);
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to run campaign.",
      });
    } finally {
      setRunningId(null);
    }
  };

  const handleDeleteCampaign = async (id: string) => {
    await fetch(`/api/campaigns/${id}`, { method: "DELETE" });
    await onRefresh();
  };

  const handleRestoreLead = async (id: string) => {
    await fetch(`/api/leads/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isBlacklisted: false, isConsultancy: false }),
    });
    await onRefresh();
  };

  return (
    <div className="space-y-6">
      {banner && (
        <div
          className={cn(
            "rounded-lg border px-4 py-2.5 text-xs font-medium",
            banner.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          )}
        >
          {banner.text}
        </div>
      )}

      {/* Create Campaign Card */}
      <form
        onSubmit={handleCreateCampaign}
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Create Search Campaign
            </h2>
            <p className="text-xs text-slate-500">
              Active campaigns run automatically every day at 09:00 AM via node-cron.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Daily Auto-Run Enabled
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-3 space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Campaign Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Chennai SaaS React Hiring"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Industry Domain
            </label>
            <select
              value={industryDomain}
              onChange={(e) => setIndustryDomain(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
              aria-label="Industry Domain"
            >
              {CANONICAL_INDUSTRY_DOMAINS.map((domain) => (
                <option key={domain} value={domain}>
                  {domain}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-3">
            <ChipInput
              label="Locations"
              values={locations}
              onChange={setLocations}
            />
          </div>

          <div className="lg:col-span-2 space-y-1.5">
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Portals
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PORTAL_OPTIONS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => togglePortal(p)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-[11px] font-medium",
                    portals.includes(p)
                      ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                      : "border-slate-200 bg-white text-slate-500"
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">
              Time Window:
            </label>
            <select
              value={dateFilterType}
              onChange={(e) =>
                setDateFilterType(e.target.value as DateFilterType)
              }
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
            >
              <option value="PAST_24H">Past 24 Hours</option>
              <option value="PAST_3D">Past 3 Days</option>
              <option value="PAST_7D">Past 7 Days</option>
              <option value="PAST_14D">Past 14 Days</option>
              <option value="PAST_30D">Past 30 Days</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={isCreating}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {isCreating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            Save Search Campaign
          </button>
        </div>
      </form>

      {/* Saved Campaigns Table */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <CalendarClock className="h-4 w-4 text-indigo-600" />
            Saved Search Campaigns ({campaigns.length})
          </h3>
        </div>

        <div className="divide-y divide-slate-100">
          {campaigns.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No saved search campaigns yet.
            </div>
          ) : (
            campaigns.map((c) => (
              <div
                key={c.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-slate-900">
                      {c.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleToggleActive(c)}
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium border",
                        c.isActive
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-slate-200 bg-slate-100 text-slate-600"
                      )}
                    >
                      {c.isActive ? "Auto-Run Active" : "Paused"}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                    <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 border border-indigo-100">
                      {c.industryDomain}
                    </span>
                    {c.targetRoles.length > 0 && (
                      <>
                        <span className="text-slate-300">|</span>
                        <span className="text-slate-500">
                          {c.targetRoles.join(", ")}
                        </span>
                      </>
                    )}
                    <span className="text-slate-300">|</span>
                    <span className="font-medium text-slate-700">Locations:</span>
                    {c.locations.join(", ")}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {c.portals.map((p) => (
                      <PortalBadge key={p} portal={p} size="xs" />
                    ))}
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-mono text-slate-600">
                      {c.dateFilterType.replace(/_/g, " ")}
                    </span>
                    <span className="text-[11px] text-slate-400 ml-1">
                      Last run: {formatRelativeDate(c.lastRunAt)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleRunCampaign(c)}
                    disabled={runningId === c.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-60"
                  >
                    {runningId === c.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    Run Now
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteCampaign(c.id)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200"
                    title="Delete campaign"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Blacklisted / Consultancy Manager */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Ban className="h-4 w-4 text-rose-600" />
            Blacklisted & Consultancy Companies ({blacklistedLeads.length})
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            These companies are permanently skipped during live and scheduled discovery runs.
          </p>
        </div>

        <div className="divide-y divide-slate-100">
          {blacklistedLeads.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No blacklisted companies. Use &ldquo;Blacklist / Mark as Consultancy&rdquo; inside any Lead Dossier to exclude a company.
            </div>
          ) : (
            blacklistedLeads.map((b) => (
              <div
                key={b.id}
                className="flex items-center justify-between px-5 py-3"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900">
                    {b.companyName}
                  </div>
                  <div className="text-xs text-slate-500">
                    {b.industry || "Marked as consultancy / excluded"} •{" "}
                    {b.jobSignals.length} signal(s)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRestoreLead(b.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restore to Inbox
                </button>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
