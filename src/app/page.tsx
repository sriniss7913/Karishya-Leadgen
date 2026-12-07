"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Briefcase,
  Building2,
  CheckCircle2,
  Filter,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  Phone,
  Search,
  Settings2,
  Shield,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { LinkedInIcon } from "@/components/LinkedInIcon";
import type { PublicUserDTO } from "@/types/auth";
import type {
  CompanyLeadDTO,
  DateFilterType,
  KpiStatsDTO,
  SearchCampaignDTO,
} from "@/types/leads";
import { DiscoveryPanel } from "@/components/DiscoveryPanel";
import { LeadDossierDrawer } from "@/components/LeadDossierDrawer";
import { CampaignsBlacklistManager } from "@/components/CampaignsBlacklistManager";
import { PortalBadge } from "@/components/PortalBadge";
import { LeadScoreBadge, LeadStatusBadge } from "@/components/LeadStatusBadge";
import {
  DEFAULT_GEMINI_MODEL,
  PORTAL_OPTIONS,
  cn,
  resolveGeminiModel,
  type GeminiFlashModelId,
} from "@/lib/utils";

type ActiveTab = "inbox" | "campaigns";

export default function DashboardPage() {
  const router = useRouter();

  const [currentUser, setCurrentUser] = useState<PublicUserDTO | null>(null);
  const [authChecking, setAuthChecking] = useState(true);

  const [activeTab, setActiveTab] = useState<ActiveTab>("inbox");

  const [leads, setLeads] = useState<CompanyLeadDTO[]>([]);
  const [blacklistedLeads, setBlacklistedLeads] = useState<CompanyLeadDTO[]>([]);
  const [campaigns, setCampaigns] = useState<SearchCampaignDTO[]>([]);
  const [kpis, setKpis] = useState<KpiStatsDTO>({
    totalActive: 0,
    newToday: 0,
    enrichedContacts: 0,
    convertedClients: 0,
    blacklistedCount: 0,
  });

  const [selectedLead, setSelectedLead] = useState<CompanyLeadDTO | null>(null);
  const [selectedModel, setSelectedModel] =
    useState<GeminiFlashModelId>(DEFAULT_GEMINI_MODEL);
  const [loading, setLoading] = useState(true);
  const [geminiConfigured, setGeminiConfigured] = useState(true);
  const [apifyConfigured, setApifyConfigured] = useState(true);
  const [apolloConfigured, setApolloConfigured] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);

  // Inbox Filters
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [portalFilter, setPortalFilter] = useState("ALL");
  const [locationFilter, setLocationFilter] = useState("");
  const [minScoreFilter, setMinScoreFilter] = useState("0");
  const [postedWithinFilter, setPostedWithinFilter] = useState("ALL");
  const [searchFilter, setSearchFilter] = useState("");

  const redirectToLogin = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }, [router]);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      const data = await res.json();
      setGeminiConfigured(Boolean(data.geminiConfigured));
      setApifyConfigured(Boolean(data.apifyConfigured));
      setApolloConfigured(Boolean(data.apolloConfigured));
      if (data.model) {
        setSelectedModel(resolveGeminiModel(data.model));
      }
      if (!data.databaseConnected) {
        setDbError("Database connection unavailable. Check PostgreSQL status.");
      } else {
        setDbError(null);
      }
    } catch {
      setDbError("Unable to reach backend health endpoint.");
    }
  }, []);

  const fetchInbox = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (portalFilter !== "ALL") params.set("portal", portalFilter);
      if (locationFilter.trim()) params.set("location", locationFilter.trim());
      if (minScoreFilter !== "0") params.set("minScore", minScoreFilter);
      if (postedWithinFilter !== "ALL") params.set("postedWithin", postedWithinFilter);
      if (searchFilter.trim()) params.set("search", searchFilter.trim());

      const res = await fetch(`/api/leads?${params.toString()}`);
      if (res.status === 401 || res.status === 403) {
        await redirectToLogin();
        return;
      }
      const data = await res.json();
      if (res.ok) {
        setLeads(data.leads ?? []);
        if (data.kpis) setKpis(data.kpis);
        setSelectedLead((prev) =>
          prev
            ? (data.leads as CompanyLeadDTO[]).find((l) => l.id === prev.id) ?? prev
            : null
        );
      }
    } finally {
      setLoading(false);
    }
  }, [
    statusFilter,
    portalFilter,
    locationFilter,
    minScoreFilter,
    postedWithinFilter,
    searchFilter,
    redirectToLogin,
  ]);

  const fetchCampaignsAndBlacklist = useCallback(async () => {
    const [campRes, blRes] = await Promise.all([
      fetch("/api/campaigns"),
      fetch("/api/leads?blacklisted=true"),
    ]);
    if (
      campRes.status === 401 ||
      campRes.status === 403 ||
      blRes.status === 401 ||
      blRes.status === 403
    ) {
      await redirectToLogin();
      return;
    }
    if (campRes.ok) {
      const campData = await campRes.json();
      setCampaigns(campData.campaigns ?? []);
    }
    if (blRes.ok) {
      const blData = await blRes.json();
      setBlacklistedLeads(blData.leads ?? []);
    }
  }, [redirectToLogin]);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchInbox(), fetchCampaignsAndBlacklist(), fetchHealth()]);
  }, [fetchInbox, fetchCampaignsAndBlacklist, fetchHealth]);

  const handleDiscoveryCompleted = useCallback(
    async (dateFilterType?: DateFilterType) => {
      if (dateFilterType && dateFilterType !== "CUSTOM_RANGE") {
        setPostedWithinFilter(dateFilterType);
      }
      await Promise.all([fetchInbox(), fetchCampaignsAndBlacklist(), fetchHealth()]);
    },
    [fetchInbox, fetchCampaignsAndBlacklist, fetchHealth]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) {
          await redirectToLogin();
          return;
        }
        const data = await res.json();
        if (!data.user) {
          await redirectToLogin();
          return;
        }
        if (active) {
          setCurrentUser(data.user as PublicUserDTO);
          setAuthChecking(false);
        }
      } catch {
        if (active) await redirectToLogin();
      }
    })();

    return () => {
      active = false;
    };
  }, [redirectToLogin]);

  useEffect(() => {
    if (!currentUser) return;
    void fetchHealth();
    void fetchCampaignsAndBlacklist();
  }, [currentUser, fetchHealth, fetchCampaignsAndBlacklist]);

  useEffect(() => {
    if (!currentUser) return;
    void fetchInbox();
  }, [currentUser, fetchInbox]);

  const handleAdminModelChange = useCallback(
    async (nextModel: GeminiFlashModelId) => {
      setSelectedModel(nextModel);
      if (currentUser?.role !== "admin") return;
      try {
        await fetch("/api/admin/settings", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ geminiModel: nextModel }),
        });
      } catch {
        // Non-fatal UI sync
      }
    },
    [currentUser]
  );

  const handleLeadUpdated = (updated: CompanyLeadDTO) => {
    setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    setSelectedLead(updated);
    void fetchInbox();
  };

  const handleLeadBlacklisted = (id: string) => {
    setLeads((prev) => prev.filter((l) => l.id !== id));
    setSelectedLead(null);
    void refreshAll();
  };

  if (authChecking || !currentUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
          Verifying workspace access...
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
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-sm">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-slate-900">
                Karishya LeadGen AI
              </h1>
              <p className="text-[11px] text-slate-500">
                B2B Hiring Signal Discovery &amp; HR Enrichment Engine
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <nav
              aria-label="Primary navigation"
              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100/80 p-1"
            >
              <button
                type="button"
                onClick={() => setActiveTab("inbox")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition",
                  activeTab === "inbox"
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                <Inbox className="h-3.5 w-3.5" />
                Lead Inbox
                <span className="rounded-full bg-indigo-50 px-1.5 py-0.5 text-[10px] font-mono text-indigo-700">
                  {kpis.totalActive}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("campaigns")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition",
                  activeTab === "campaigns"
                    ? "bg-white text-indigo-700 shadow-sm"
                    : "text-slate-600 hover:text-slate-900"
                )}
              >
                <Settings2 className="h-3.5 w-3.5" />
                Campaigns &amp; Blacklist
                {kpis.blacklistedCount > 0 && (
                  <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-mono text-slate-700">
                    {kpis.blacklistedCount}
                  </span>
                )}
              </button>
              {currentUser.role === "admin" && (
                <Link
                  href="/admin/users"
                  className="inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-white hover:text-indigo-700 hover:shadow-sm"
                >
                  <Shield className="h-3.5 w-3.5" />
                  Admin Panel
                </Link>
              )}
            </nav>

            <div className="flex items-center gap-2 border-l border-slate-200 pl-3">
              <div className="hidden sm:block text-right">
                <div className="text-xs font-semibold text-slate-800">
                  {currentUser.full_name}
                </div>
                <div className="text-[10px] font-mono uppercase text-slate-500">
                  {currentUser.role === "admin" ? (
                    <span className="text-indigo-600">Admin</span>
                  ) : (
                    "Member"
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void redirectToLogin()}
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
        {dbError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
            {dbError}
          </div>
        )}

        {/* Top KPI Bar */}
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard
            title="Total Active Hiring Companies"
            value={kpis.totalActive}
            icon={<Building2 className="h-4 w-4 text-indigo-600" />}
            accent="bg-indigo-50 border-indigo-100"
          />
          <KpiCard
            title="New Leads Today"
            value={kpis.newToday}
            icon={<Briefcase className="h-4 w-4 text-sky-600" />}
            accent="bg-sky-50 border-sky-100"
          />
          <KpiCard
            title="Enriched HR Contacts"
            value={kpis.enrichedContacts}
            icon={<UserCheck className="h-4 w-4 text-amber-600" />}
            accent="bg-amber-50 border-amber-100"
          />
          <KpiCard
            title="Converted Clients"
            value={kpis.convertedClients}
            icon={<CheckCircle2 className="h-4 w-4 text-emerald-600" />}
            accent="bg-emerald-50 border-emerald-100"
          />
        </section>

        {activeTab === "inbox" ? (
          <>
            {/* Quick Scan Trigger */}
            <DiscoveryPanel
              geminiConfigured={geminiConfigured}
              apifyConfigured={apifyConfigured}
              apolloConfigured={apolloConfigured}
              isAdmin={currentUser.role === "admin"}
              selectedModel={selectedModel}
              onModelChange={handleAdminModelChange}
              onDiscoveryCompleted={handleDiscoveryCompleted}
            />

            {/* Lead Inbox Table */}
            <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              {/* Filter Bar */}
              <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                    <Filter className="h-4 w-4 text-slate-400" />
                    Lead Inbox
                    <span className="font-normal text-slate-500">
                      ({leads.length} matching companies)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={searchFilter}
                        onChange={(e) => setSearchFilter(e.target.value)}
                        placeholder="Search company, role, HR..."
                        className="w-48 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>

                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Filter by Status"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="NEW">New</option>
                      <option value="CONTACTED">Contacted</option>
                      <option value="QUALIFIED">Qualified</option>
                      <option value="CONVERTED_TO_CLIENT">Converted</option>
                      <option value="REJECTED">Rejected</option>
                    </select>

                    <select
                      value={portalFilter}
                      onChange={(e) => setPortalFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Filter by Portal"
                    >
                      <option value="ALL">All Portals</option>
                      {PORTAL_OPTIONS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={locationFilter}
                      onChange={(e) => setLocationFilter(e.target.value)}
                      placeholder="Location..."
                      className="w-32 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                    />

                    <select
                      value={minScoreFilter}
                      onChange={(e) => setMinScoreFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Minimum Lead Score"
                    >
                      <option value="0">Any Score</option>
                      <option value="50">Score 50+</option>
                      <option value="70">Score 70+</option>
                      <option value="85">Score 85+</option>
                    </select>

                    <select
                      value={postedWithinFilter}
                      onChange={(e) => setPostedWithinFilter(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Filter by Posted Date"
                    >
                      <option value="ALL">Posted: Any Time</option>
                      <option value="PAST_24H">Posted: Past 24h</option>
                      <option value="PAST_3D">Posted: Past 3d</option>
                      <option value="PAST_7D">Posted: Past 7d</option>
                      <option value="PAST_14D">Posted: Past 14d</option>
                      <option value="PAST_30D">Posted: Past 30d</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="px-5 py-3">Company</th>
                      <th className="px-4 py-3">Open Roles &amp; Portals</th>
                      <th className="px-4 py-3">Top Decision Maker</th>
                      <th className="px-4 py-3">Contacts</th>
                      <th className="px-4 py-3">Score</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loading ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-5 py-12 text-center text-xs text-slate-500"
                        >
                          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                          Loading B2B hiring leads...
                        </td>
                      </tr>
                    ) : leads.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-5 py-12 text-center text-xs text-slate-500"
                        >
                          No hiring companies match your current filters. Try
                          clearing filters or running a new live discovery scan.
                        </td>
                      </tr>
                    ) : (
                      leads.map((lead) => {
                        const uniquePortals = Array.from(
                          new Set(lead.jobSignals.map((j) => j.portalSource))
                        );
                        const topDm = lead.decisionMakers[0];
                        const hasEmail = lead.decisionMakers.some((d) =>
                          Boolean(d.email)
                        );
                        const hasPhone = lead.decisionMakers.some((d) =>
                          Boolean(d.phoneOrWhatsapp)
                        );
                        const hasLinkedin = lead.decisionMakers.some((d) =>
                          Boolean(d.linkedinProfileUrl)
                        );
                        const needsApollo =
                          lead.apifyDeepScanStatus === "FAILED_OR_EMPTY" &&
                          !hasEmail &&
                          !hasPhone;
                        const isSelected = selectedLead?.id === lead.id;

                        return (
                          <tr
                            key={lead.id}
                            onClick={() => setSelectedLead(lead)}
                            className={cn(
                              "cursor-pointer transition hover:bg-indigo-50/40",
                              isSelected && "bg-indigo-50/70"
                            )}
                          >
                            <td className="px-5 py-3.5">
                              <div className="font-semibold text-slate-900">
                                {lead.companyName}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {lead.industry || "Direct Employer"}
                                {lead.companySize ? ` • ${lead.companySize}` : ""}
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-xs font-semibold text-slate-800">
                                  {lead.jobSignals.length}{" "}
                                  {lead.jobSignals.length === 1 ? "role" : "roles"}
                                </span>
                                {uniquePortals.map((portal) => (
                                  <PortalBadge
                                    key={portal}
                                    portal={portal}
                                    size="xs"
                                  />
                                ))}
                              </div>
                              {lead.jobSignals[0] && (
                                <div className="text-xs text-slate-500 truncate max-w-[240px] mt-0.5">
                                  {lead.jobSignals[0].jobTitle} (
                                  {lead.jobSignals[0].location})
                                </div>
                              )}
                            </td>

                            <td className="px-4 py-3.5">
                              {topDm ? (
                                <div>
                                  <div className="font-medium text-slate-800 text-xs">
                                    {topDm.fullName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 truncate max-w-[190px]">
                                    {topDm.designation}
                                  </div>
                                </div>
                              ) : needsApollo ? (
                                <span className="text-xs font-medium text-amber-700">
                                  No Direct Contact
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400 italic">
                                  Pending enrichment
                                </span>
                              )}
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-2">
                                <span
                                  title={
                                    hasEmail ? "Email available" : "No email"
                                  }
                                  className={cn(
                                    "rounded p-1",
                                    hasEmail
                                      ? "bg-emerald-50 text-emerald-700"
                                      : "bg-slate-100 text-slate-300"
                                  )}
                                >
                                  <Mail className="h-3.5 w-3.5" />
                                </span>
                                <span
                                  title={
                                    hasPhone
                                      ? "Phone/WhatsApp available"
                                      : "No phone"
                                  }
                                  className={cn(
                                    "rounded p-1",
                                    hasPhone
                                      ? "bg-emerald-50 text-emerald-700"
                                      : "bg-slate-100 text-slate-300"
                                  )}
                                >
                                  <Phone className="h-3.5 w-3.5" />
                                </span>
                                <span
                                  title={
                                    hasLinkedin
                                      ? "LinkedIn profile available"
                                      : "No LinkedIn URL"
                                  }
                                  className={cn(
                                    "rounded p-1",
                                    hasLinkedin
                                      ? "bg-blue-50 text-blue-700"
                                      : "bg-slate-100 text-slate-300"
                                  )}
                                >
                                  <LinkedInIcon className="h-3.5 w-3.5" />
                                </span>
                                {needsApollo && (
                                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 whitespace-nowrap">
                                    Needs Apollo
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <LeadScoreBadge score={lead.leadScore} />
                            </td>

                            <td className="px-4 py-3.5">
                              <LeadStatusBadge status={lead.status} />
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
        ) : (
          <CampaignsBlacklistManager
            campaigns={campaigns}
            blacklistedLeads={blacklistedLeads}
            onRefresh={refreshAll}
          />
        )}
      </main>

      {/* Right Slide-Over Dossier Drawer */}
      <LeadDossierDrawer
        lead={selectedLead}
        selectedModel={selectedModel}
        onClose={() => setSelectedLead(null)}
        onLeadUpdated={handleLeadUpdated}
        onLeadBlacklisted={handleLeadBlacklisted}
      />
    </div>
  );
}

function KpiCard({
  title,
  value,
  icon,
  accent,
}: {
  title: string;
  value: number;
  icon: React.ReactNode;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex items-center justify-between">
      <div>
        <div className="text-xs font-medium text-slate-500">{title}</div>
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
