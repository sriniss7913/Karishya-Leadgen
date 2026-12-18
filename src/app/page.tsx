"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Filter,
  Inbox,
  LayoutGrid,
  Loader2,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  RotateCcw,
  Search,
  Settings2,
  Shield,
  Sparkles,
  Table2,
  Trash2,
  UserCheck,
  X,
  Zap,
} from "lucide-react";
import type { PublicUserDTO } from "@/types/auth";
import type {
  CompanyLeadDTO,
  DateFilterType,
  KpiStatsDTO,
  SearchCampaignDTO,
} from "@/types/leads";
import { DiscoveryPanel } from "@/components/DiscoveryPanel";
import { LeadDossierDrawer } from "@/components/LeadDossierDrawer";
import { BulkEmailModal } from "@/components/BulkEmailModal";
import { CampaignsBlacklistManager } from "@/components/CampaignsBlacklistManager";
import { PortalBadge } from "@/components/PortalBadge";
import { LeadScoreBadge, LeadStatusBadge } from "@/components/LeadStatusBadge";
import {
  CANONICAL_INDUSTRY_DOMAINS,
  buildStaticOutreachTemplate,
} from "@/lib/industryDomains";
import { SME_SIZE_LABELS, formatWhatsAppNumber } from "@/lib/normalize";
import {
  DEFAULT_GEMINI_MODEL,
  PORTAL_OPTIONS,
  cn,
  formatLeadPostedCell,
  formatScrapedDateTime,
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
  const [contactOutConfigured, setContactOutConfigured] = useState(false);
  const [signalHireConfigured, setSignalHireConfigured] = useState(false);
  const [hunterConfigured, setHunterConfigured] = useState(false);
  const [serperConfigured, setSerperConfigured] = useState(false);
  const [getProspectConfigured, setGetProspectConfigured] = useState(false);
  const [enrichingProvider, setEnrichingProvider] = useState<
    Record<
      string,
      "CONTACTOUT" | "SIGNALHIRE" | "HUNTER" | "SERPER" | "GETPROSPECT" | null
    >
  >({});
  const [pendingSignalHireIds, setPendingSignalHireIds] = useState<
    Record<string, boolean>
  >({});
  const [timedOutSignalHireIds, setTimedOutSignalHireIds] = useState<
    Record<string, boolean>
  >({});
  const [promotingSecondary, setPromotingSecondary] = useState<
    Record<
      string,
      | "email"
      | "phone"
      | "hunterEmail"
      | "hunterPhone"
      | "serperEmail"
      | "serperPhone"
      | "getProspectEmail"
      | "getProspectPhone"
      | null
    >
  >({});
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [targetLeadsPerRun, setTargetLeadsPerRun] = useState(40);
  const [targetLeadsPerPortal, setTargetLeadsPerPortal] = useState(10);
  const [dbError, setDbError] = useState<string | null>(null);

  // Inbox Filters, Sorting & View Mode
  const [viewMode, setViewMode] = useState<"table" | "domains">("table");
  const [industryDomainFilter, setIndustryDomainFilter] = useState("ALL");
  const [domainCounts, setDomainCounts] = useState<Record<string, number>>({});
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [portalFilter, setPortalFilter] = useState("ALL");
  const [locationFilter, setLocationFilter] = useState("");
  const [minScoreFilter, setMinScoreFilter] = useState("0");
  const [postedWithinFilter, setPostedWithinFilter] = useState("ALL");
  const [employeeSizeFilter, setEmployeeSizeFilter] = useState("ALL_SME");
  const [under3000Only, setUnder3000Only] = useState(true);
  const [gmailOnly, setGmailOnly] = useState(false);
  const [searchFilter, setSearchFilter] = useState("");
  const [sortBy, setSortBy] = useState<"score" | "postedAt" | "scrapedAt">("postedAt");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectAllFiltered, setSelectAllFiltered] = useState(false);
  const [trashMode, setTrashMode] = useState(false);
  const [trashCount, setTrashCount] = useState(0);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletePasswordError, setDeletePasswordError] = useState<string | null>(null);
  const [undoState, setUndoState] = useState<{
    deletedCount: number;
    deletedIds: string[];
  } | null>(null);
  const [restoringUndo, setRestoringUndo] = useState(false);
  const [restoredToast, setRestoredToast] = useState<string | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [purgingTrash, setPurgingTrash] = useState(false);
  const [bulkEmailOpen, setBulkEmailOpen] = useState(false);
  const [removingLeadId, setRemovingLeadId] = useState<string | null>(null);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  const redirectToLogin = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }, [router]);

  const refreshCurrentUser = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me");
      if (!res.ok) return;
      const data = await res.json();
      if (data.user) {
        setCurrentUser(data.user as PublicUserDTO);
      }
    } catch {
      // Non-fatal quota refresh failure
    }
  }, []);

  const fetchHealth = useCallback(async () => {
    try {
      const res = await fetch("/api/health");
      const data = await res.json();
      setGeminiConfigured(Boolean(data.geminiConfigured));
      setApifyConfigured(Boolean(data.apifyConfigured));
      setApolloConfigured(Boolean(data.apolloConfigured));
      setContactOutConfigured(Boolean(data.contactOutConfigured));
      setSignalHireConfigured(Boolean(data.signalHireConfigured));
      setHunterConfigured(Boolean(data.hunterConfigured));
      setSerperConfigured(Boolean(data.serperConfigured));
      setGetProspectConfigured(Boolean(data.getProspectConfigured));
      if (data.model) {
        setSelectedModel(resolveGeminiModel(data.model));
      }
      if (data.pipelineConfig) {
        if (typeof data.pipelineConfig.targetLeadsPerRun === "number") {
          setTargetLeadsPerRun(data.pipelineConfig.targetLeadsPerRun);
        }
        if (typeof data.pipelineConfig.targetLeadsPerPortal === "number") {
          setTargetLeadsPerPortal(data.pipelineConfig.targetLeadsPerPortal);
        }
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
      if (industryDomainFilter !== "ALL") {
        params.set("industryDomain", industryDomainFilter);
      }
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (portalFilter !== "ALL") params.set("portal", portalFilter);
      if (locationFilter.trim()) params.set("location", locationFilter.trim());
      if (minScoreFilter !== "0") params.set("minScore", minScoreFilter);
      if (postedWithinFilter !== "ALL") params.set("postedWithin", postedWithinFilter);
      if (employeeSizeFilter !== "ALL" && employeeSizeFilter !== "ALL_SME") {
        params.set("employeeSize", employeeSizeFilter);
      }
      params.set("under3000", under3000Only ? "true" : "false");
      if (gmailOnly) {
        params.set("gmailOnly", "true");
      }
      if (searchFilter.trim()) params.set("search", searchFilter.trim());
      params.set("sortBy", sortBy);
      if (trashMode) {
        params.set("trash", "true");
      }

      const res = await fetch(`/api/leads?${params.toString()}`);
      if (res.status === 401 || res.status === 403) {
        await redirectToLogin();
        return;
      }
      const data = await res.json();
      if (res.ok) {
        const fetched = (data.leads ?? []) as CompanyLeadDTO[];
        setLeads(fetched);
        const validSet = new Set(fetched.map((l) => l.id));
        setSelectedIds((prev) => prev.filter((id) => validSet.has(id)));
        if (data.kpis) setKpis(data.kpis);
        if (data.domainCounts) setDomainCounts(data.domainCounts);
        if (typeof data.trashCount === "number") setTrashCount(data.trashCount);
        setSelectedLead((prev) =>
          prev ? fetched.find((l) => l.id === prev.id) ?? prev : null
        );
      }
    } finally {
      setLoading(false);
    }
  }, [
    industryDomainFilter,
    statusFilter,
    portalFilter,
    locationFilter,
    minScoreFilter,
    postedWithinFilter,
    employeeSizeFilter,
    under3000Only,
    gmailOnly,
    searchFilter,
    sortBy,
    trashMode,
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
      await Promise.all([
        fetchInbox(),
        fetchCampaignsAndBlacklist(),
        fetchHealth(),
        refreshCurrentUser(),
      ]);
    },
    [fetchInbox, fetchCampaignsAndBlacklist, fetchHealth, refreshCurrentUser]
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

  useEffect(() => {
    const onCompleted = (e: Event) => {
      const detail = (e as CustomEvent<{ searchRun?: { dateFilterType?: DateFilterType } }>)
        .detail;
      void handleDiscoveryCompleted(detail?.searchRun?.dateFilterType);
    };
    window.addEventListener("karishya:discovery-completed", onCompleted);
    return () =>
      window.removeEventListener("karishya:discovery-completed", onCompleted);
  }, [handleDiscoveryCompleted]);

  const handleLeadUpdated = (updated: CompanyLeadDTO) => {
    setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
    setSelectedLead(updated);
    void fetchInbox();
  };

  const handleLeadBlacklisted = (id: string) => {
    setLeads((prev) => prev.filter((l) => l.id !== id));
    setSelectedIds((prev) => prev.filter((item) => item !== id));
    setSelectedLead(null);
    void refreshAll();
  };

  const totalFilteredLeads = leads.length;
  const totalPages = Math.max(1, Math.ceil(totalFilteredLeads / pageSize));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const paginatedLeads = useMemo(() => {
    const start = (page - 1) * pageSize;
    return leads.slice(start, start + pageSize);
  }, [leads, page, pageSize]);

  const currentPageIds = useMemo(
    () => paginatedLeads.map((l) => l.id),
    [paginatedLeads]
  );

  const selectedOnPageCount = useMemo(
    () => currentPageIds.filter((id) => selectedIds.includes(id)).length,
    [currentPageIds, selectedIds]
  );

  const allPageSelected =
    currentPageIds.length > 0 && selectedOnPageCount === currentPageIds.length;
  const somePageSelected = selectedOnPageCount > 0 && !allPageSelected;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = somePageSelected;
    }
  }, [somePageSelected]);

  // Clear selection whenever page, pageSize, trashMode, or filter params change
  useEffect(() => {
    setSelectedIds([]);
    setSelectAllFiltered(false);
  }, [
    page,
    pageSize,
    trashMode,
    industryDomainFilter,
    statusFilter,
    portalFilter,
    locationFilter,
    minScoreFilter,
    postedWithinFilter,
    employeeSizeFilter,
    under3000Only,
    gmailOnly,
    searchFilter,
    sortBy,
  ]);

  // Reset to page 1 when filters or pageSize change
  useEffect(() => {
    setPage(1);
  }, [
    pageSize,
    trashMode,
    industryDomainFilter,
    statusFilter,
    portalFilter,
    locationFilter,
    minScoreFilter,
    postedWithinFilter,
    employeeSizeFilter,
    under3000Only,
    gmailOnly,
    searchFilter,
    sortBy,
  ]);

  // Auto-dismiss Undo banner after 20 seconds
  useEffect(() => {
    if (!undoState) return;
    const timer = setTimeout(() => {
      setUndoState(null);
    }, 20_000);
    return () => clearTimeout(timer);
  }, [undoState]);

  useEffect(() => {
    if (!restoredToast) return;
    const timer = setTimeout(() => {
      setRestoredToast(null);
    }, 5_000);
    return () => clearTimeout(timer);
  }, [restoredToast]);

  useEffect(() => {
    if (!errorToast) return;
    const timer = setTimeout(() => {
      setErrorToast(null);
    }, 8_000);
    return () => clearTimeout(timer);
  }, [errorToast]);

  const toggleSelectPage = () => {
    if (currentPageIds.length === 0) return;
    setSelectAllFiltered(false);
    if (allPageSelected) {
      const pageSet = new Set(currentPageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...currentPageIds])));
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectAllFiltered(false);
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleRemoveSingleLead = async (lead: CompanyLeadDTO) => {
    if (
      !window.confirm(
        `Move "${lead.companyName}" to Trash?`
      )
    ) {
      return;
    }

    setRemovingLeadId(lead.id);
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setDbError(data.error || "Failed to remove lead.");
        return;
      }
      setLeads((prev) => prev.filter((l) => l.id !== lead.id));
      setSelectedIds((prev) => prev.filter((id) => id !== lead.id));
      if (selectedLead?.id === lead.id) {
        setSelectedLead(null);
      }
      setUndoState({ deletedCount: 1, deletedIds: [lead.id] });
      void refreshAll();
    } catch {
      setDbError("Network error while removing lead.");
    } finally {
      setRemovingLeadId(null);
    }
  };

  const handleOpenBulkDelete = () => {
    if (selectedIds.length === 0 && !selectAllFiltered) return;
    setDeletePassword("");
    setDeletePasswordError(null);
    setDeleteModalOpen(true);
  };

  const handleConfirmBulkDelete = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!deletePassword) {
      setDeletePasswordError("Please enter your password to confirm deletion.");
      return;
    }

    setBulkDeleting(true);
    setDeletePasswordError(null);
    try {
      const res = await fetch("/api/leads/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadIds: selectAllFiltered ? undefined : selectedIds,
          selectAllFiltered,
          filters: selectAllFiltered
            ? {
                industryDomain: industryDomainFilter,
                status: statusFilter,
                portal: portalFilter,
                location: locationFilter.trim(),
                minScore: minScoreFilter,
                postedWithin: postedWithinFilter,
                employeeSize:
                  employeeSizeFilter !== "ALL" &&
                  employeeSizeFilter !== "ALL_SME"
                    ? employeeSizeFilter
                    : undefined,
                under3000: under3000Only,
                gmailOnly,
                search: searchFilter.trim(),
              }
            : undefined,
          password: deletePassword,
        }),
      });
      const data = await res.json();
      if (res.status === 403) {
        setDeletePasswordError(
          data.error || "Incorrect password. Bulk deletion cancelled."
        );
        return;
      }
      if (!res.ok) {
        setDeletePasswordError(data.error || "Bulk delete failed.");
        return;
      }

      const deletedIds = Array.isArray(data.deletedIds)
        ? (data.deletedIds as string[])
        : selectedIds;
      const deletedCount = Number(data.deletedCount ?? deletedIds.length);
      const deletedSet = new Set(deletedIds);

      setLeads((prev) => prev.filter((l) => !deletedSet.has(l.id)));
      if (selectedLead && deletedSet.has(selectedLead.id)) {
        setSelectedLead(null);
      }
      setSelectedIds([]);
      setSelectAllFiltered(false);
      setDeleteModalOpen(false);
      setDeletePassword("");
      setDeletePasswordError(null);
      if (deletedCount > 0) {
        setUndoState({ deletedCount, deletedIds });
      }
      void refreshAll();
    } catch {
      setDeletePasswordError("Network error while deleting selected leads.");
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleRestoreLeads = async (
    idsToRestore: string[],
    fromUndo = false
  ) => {
    if (idsToRestore.length === 0) return;
    if (fromUndo) setRestoringUndo(true);
    try {
      const res = await fetch("/api/leads/bulk-restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leadIds: idsToRestore }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDbError(data.error || "Failed to restore leads from Trash.");
        return;
      }
      const restoredCount = Number(data.restoredCount ?? idsToRestore.length);
      setUndoState(null);
      setSelectedIds([]);
      setSelectAllFiltered(false);
      setRestoredToast(`Restored ${restoredCount} lead(s) from Trash.`);
      await refreshAll();
    } catch {
      setDbError("Network error while restoring leads.");
    } finally {
      if (fromUndo) setRestoringUndo(false);
    }
  };

  const handlePurgeTrash = async (idsToPurge?: string[]) => {
    const label =
      idsToPurge && idsToPurge.length > 0
        ? `Permanently delete ${idsToPurge.length} selected lead(s) from PostgreSQL? This cannot be undone.`
        : "Permanently purge all soft-deleted leads older than 30 days? This cannot be undone.";
    if (!window.confirm(label)) return;

    setPurgingTrash(true);
    try {
      const res = await fetch("/api/leads/trash/purge", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          idsToPurge && idsToPurge.length > 0
            ? { leadIds: idsToPurge }
            : { olderThanDays: 30 }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setDbError(data.error || "Failed to purge Trash.");
        return;
      }
      setSelectedIds([]);
      setRestoredToast(
        `Permanently purged ${data.purgedCount ?? 0} lead(s) from Trash.`
      );
      await refreshAll();
    } catch {
      setDbError("Network error while purging Trash.");
    } finally {
      setPurgingTrash(false);
    }
  };

  const handleCopyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedText(value);
      setTimeout(() => {
        setCopiedText((prev) => (prev === value ? null : prev));
      }, 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleEnrichProvider = async (
    lead: CompanyLeadDTO,
    provider: "CONTACTOUT" | "SIGNALHIRE" | "HUNTER" | "SERPER" | "GETPROSPECT"
  ) => {
    setEnrichingProvider((prev) => ({ ...prev, [lead.id]: provider }));
    setDbError(null);
    setErrorToast(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/enrich-provider`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider }),
      });
      const data = await res.json();
      if (!res.ok) {
        const errText = data.error || `${provider} lookup failed.`;
        setDbError(errText);
        setErrorToast(errText);
        return;
      }

      if (provider === "GETPROSPECT") {
        if (data.status === "not_found") {
          setRestoredToast(
            data.message ||
              `GetProspect found no email or phone for ${lead.companyName} (0 credits used).`
          );
          return;
        }
        if (data.lead) {
          const updated = data.lead as CompanyLeadDTO;
          setLeads((prev) =>
            prev.map((l) => (l.id === updated.id ? updated : l))
          );
          setSelectedLead((prev) =>
            prev?.id === updated.id ? updated : prev
          );
          setRestoredToast(
            `GetProspect enriched ${lead.companyName}${
              updated.getProspectEmail || updated.getProspectPhone
                ? ` (${[updated.getProspectEmail, updated.getProspectPhone]
                    .filter(Boolean)
                    .join(" · ")})`
                : ""
            }.`
          );
          return;
        }
      }

      if (provider === "SERPER") {
        if (data.status === "not_found") {
          setRestoredToast(
            data.message ||
              `Serper found no Indian phone or email for ${lead.companyName}.`
          );
          return;
        }
        if (data.lead) {
          const updated = data.lead as CompanyLeadDTO;
          setLeads((prev) =>
            prev.map((l) => (l.id === updated.id ? updated : l))
          );
          setSelectedLead((prev) =>
            prev?.id === updated.id ? updated : prev
          );
          setRestoredToast(
            `Serper enriched ${lead.companyName}${
              updated.serperPhone || updated.serperEmail
                ? ` (${[updated.serperPhone, updated.serperEmail]
                    .filter(Boolean)
                    .join(" · ")})`
                : ""
            }.`
          );
          return;
        }
      }

      if (provider === "HUNTER") {
        if (data.status === "not_found") {
          setRestoredToast(
            data.message ||
              `Hunter found no email for ${lead.companyName} (0 credits used).`
          );
          return;
        }
        if (data.lead) {
          const updated = data.lead as CompanyLeadDTO;
          setLeads((prev) =>
            prev.map((l) => (l.id === updated.id ? updated : l))
          );
          setSelectedLead((prev) =>
            prev?.id === updated.id ? updated : prev
          );
          setRestoredToast(
            `Hunter enriched ${lead.companyName}${
              updated.secondaryEmail
                ? ` (${updated.secondaryEmail})`
                : ""
            }.`
          );
          return;
        }
      }

      if (provider === "CONTACTOUT" && data.lead) {
        const updated = data.lead as CompanyLeadDTO;
        setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
        setSelectedLead((prev) => (prev?.id === updated.id ? updated : prev));
        setRestoredToast(
          `ContactOut enriched ${lead.companyName}${
            updated.secondaryEmail || updated.secondaryPhone
              ? " (secondary contact saved)"
              : " (no new contact returned)"
          }.`
        );
        return;
      }

      if (provider === "SIGNALHIRE" && data.status === "pending") {
        setTimedOutSignalHireIds((prev) => ({ ...prev, [lead.id]: false }));
        setPendingSignalHireIds((prev) => ({ ...prev, [lead.id]: true }));
        setRestoredToast(
          `SignalHire lookup queued for ${lead.companyName} (ID: ${
            data.requestId ?? "pending"
          }). Waiting for webhook...`
        );
        let attempts = 0;
        const maxAttempts = 15; // 60s total (15 × 4s)
        const pollTimer = setInterval(async () => {
          attempts += 1;
          try {
            const pollRes = await fetch(`/api/leads/${lead.id}`, {
              cache: "no-store",
            });
            if (pollRes.ok) {
              const pollData = await pollRes.json();
              const refreshed = pollData.lead as CompanyLeadDTO | undefined;
              if (
                refreshed &&
                (refreshed.secondaryEmailSource === "SIGNALHIRE" ||
                  refreshed.secondaryPhoneSource === "SIGNALHIRE" ||
                  !refreshed.signalHireRequestId)
              ) {
                setLeads((prev) =>
                  prev.map((l) => (l.id === refreshed.id ? refreshed : l))
                );
                setSelectedLead((prev) =>
                  prev?.id === refreshed.id ? refreshed : prev
                );
                if (
                  refreshed.secondaryEmailSource === "SIGNALHIRE" ||
                  refreshed.secondaryPhoneSource === "SIGNALHIRE"
                ) {
                  setRestoredToast(
                    `SignalHire callback received for ${refreshed.companyName}.`
                  );
                } else {
                  setRestoredToast(
                    `SignalHire completed for ${refreshed.companyName} (no new match).`
                  );
                }
                setPendingSignalHireIds((prev) => ({
                  ...prev,
                  [lead.id]: false,
                }));
                setTimedOutSignalHireIds((prev) => ({
                  ...prev,
                  [lead.id]: false,
                }));
                clearInterval(pollTimer);
                return;
              }
            }
          } catch {
            // retry next tick
          }
          if (attempts >= maxAttempts) {
            setPendingSignalHireIds((prev) => ({ ...prev, [lead.id]: false }));
            setTimedOutSignalHireIds((prev) => ({ ...prev, [lead.id]: true }));
            setErrorToast(
              `SignalHire callback timed out after 60s for ${lead.companyName}. Click "Timed out / Retry" to try again.`
            );
            clearInterval(pollTimer);
          }
        }, 4000);
      }
    } catch {
      const errText = `Network error while querying ${provider}.`;
      setDbError(errText);
      setErrorToast(errText);
    } finally {
      setEnrichingProvider((prev) => ({ ...prev, [lead.id]: null }));
    }
  };

  const handlePromoteSecondary = async (
    lead: CompanyLeadDTO,
    field:
      | "email"
      | "phone"
      | "hunterEmail"
      | "hunterPhone"
      | "serperEmail"
      | "serperPhone"
      | "getProspectEmail"
      | "getProspectPhone"
  ) => {
    setPromotingSecondary((prev) => ({ ...prev, [lead.id]: field }));
    try {
      const res = await fetch(`/api/leads/${lead.id}/promote-secondary`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ field }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDbError(data.error || "Failed to promote secondary contact.");
        return;
      }
      if (data.lead) {
        const updated = data.lead as CompanyLeadDTO;
        setLeads((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
        setSelectedLead((prev) => (prev?.id === updated.id ? updated : prev));
        setRestoredToast(
          `Promoted secondary ${field} to primary for ${lead.companyName}.`
        );
      }
    } catch {
      setDbError("Network error while promoting secondary contact.");
    } finally {
      setPromotingSecondary((prev) => ({ ...prev, [lead.id]: null }));
    }
  };

  const [exportingCsv, setExportingCsv] = useState(false);

  const handleExportCsv = async (leadIdsOverride?: string[]) => {
    setExportingCsv(true);
    try {
      const res = await fetch("/api/leads/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          leadIdsOverride && leadIdsOverride.length > 0
            ? { leadIds: leadIdsOverride }
            : {
                industryDomain: industryDomainFilter,
                status: statusFilter,
                portal: portalFilter,
                location: locationFilter.trim(),
                minScore: Number(minScoreFilter) || 0,
                search: searchFilter.trim(),
              }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setDbError(data.error || "CSV export failed.");
        return;
      }

      if (data.downloadUrl) {
        window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
      } else if (data.csvContent) {
        const blob = new Blob([data.csvContent], {
          type: "text/csv;charset=utf-8;",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = data.fileName || "karishya-leads-export.csv";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } catch {
      setDbError("Network error while exporting CSV.");
    } finally {
      setExportingCsv(false);
    }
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
              <div className="hidden md:flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                <Zap className="h-3.5 w-3.5 text-amber-500" />
                <span>Credits:</span>
                <span className="font-mono font-bold text-slate-900">
                  {currentUser.daily_api_limit < 0
                    ? "Unlimited"
                    : `${currentUser.remaining_credits ?? 0}/${currentUser.daily_api_limit}`}
                </span>
              </div>

              <div className="hidden sm:block text-right">
                <div className="text-xs font-semibold text-slate-800">
                  {currentUser.full_name}
                </div>
                <div className="text-[10px] font-mono uppercase text-slate-500">
                  {currentUser.role === "admin" ? (
                    <span className="text-indigo-600">Admin</span>
                  ) : currentUser.role === "super_user" ? (
                    <span className="text-sky-600">Super User</span>
                  ) : (
                    "User"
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
              userRole={currentUser.role}
              targetLeadsPerRun={targetLeadsPerRun}
              targetLeadsPerPortal={targetLeadsPerPortal}
              remainingCredits={currentUser.remaining_credits}
              dailyApiLimit={currentUser.daily_api_limit}
              onDiscoveryCompleted={handleDiscoveryCompleted}
              onQuotaUpdated={refreshCurrentUser}
            />

            {/* Lead Inbox / Industry Domain Explorer */}
            <section className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
              {/* Filter Bar */}
              <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                      <Filter className="h-4 w-4 text-slate-400" />
                      Shared Master Lead Pool
                      <span className="font-normal text-slate-500">
                        ({leads.length} matching companies)
                      </span>
                    </div>

                    <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTrashMode(false);
                          setViewMode("table");
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                          !trashMode && viewMode === "table"
                            ? "bg-indigo-600 text-white shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        )}
                      >
                        <Table2 className="h-3.5 w-3.5" />
                        Excel Table
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setTrashMode(false);
                          setViewMode("domains");
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                          !trashMode && viewMode === "domains"
                            ? "bg-indigo-600 text-white shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        )}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                        By Industry Domain
                      </button>
                      {currentUser.role === "admin" && (
                        <button
                          type="button"
                          onClick={() => {
                            setTrashMode(true);
                            setViewMode("table");
                          }}
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                            trashMode
                              ? "bg-rose-600 text-white shadow-sm"
                              : "text-slate-600 hover:text-rose-700"
                          )}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Recently Deleted ({trashCount})
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleExportCsv()}
                      disabled={exportingCsv}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
                    >
                      {exportingCsv ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                      ) : (
                        <Download className="h-3.5 w-3.5 text-indigo-600" />
                      )}
                      {exportingCsv ? "Exporting..." : "Export CSV"}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={searchFilter}
                        onChange={(e) => setSearchFilter(e.target.value)}
                        placeholder="Search company, HR, city..."
                        className="w-44 rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                      />
                    </div>

                    <select
                      value={industryDomainFilter}
                      onChange={(e) => {
                        setIndustryDomainFilter(e.target.value);
                        if (viewMode === "domains") setViewMode("table");
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Filter by Industry Domain"
                    >
                      <option value="ALL">All Industry Domains</option>
                      {CANONICAL_INDUSTRY_DOMAINS.map((domain) => (
                        <option key={domain} value={domain}>
                          {domain}
                        </option>
                      ))}
                    </select>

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
                      className="w-28 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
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

                    <select
                      value={employeeSizeFilter}
                      onChange={(e) => {
                        const next = e.target.value;
                        setEmployeeSizeFilter(next);
                        if (next === "ALL") {
                          setUnder3000Only(false);
                        } else {
                          setUnder3000Only(true);
                        }
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Filter by Employee Size"
                    >
                      <option value="ALL_SME">All SME (&lt; 3,000)</option>
                      {SME_SIZE_LABELS.map((size) => (
                        <option key={size} value={size}>
                          {size} employees
                        </option>
                      ))}
                      <option value="ALL">Any Size</option>
                    </select>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={under3000Only}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setUnder3000Only(checked);
                          if (!checked && employeeSizeFilter === "ALL_SME") {
                            setEmployeeSizeFilter("ALL");
                          } else if (checked && employeeSizeFilter === "ALL") {
                            setEmployeeSizeFilter("ALL_SME");
                          }
                        }}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>&lt; 3,000 Employees</span>
                    </label>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                      <input
                        type="checkbox"
                        checked={gmailOnly}
                        onChange={(e) => setGmailOnly(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Gmail IDs Only (@gmail.com)</span>
                    </label>

                    <select
                      value={sortBy}
                      onChange={(e) =>
                        setSortBy(
                          e.target.value as "score" | "postedAt" | "scrapedAt"
                        )
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
                      aria-label="Sort leads by"
                    >
                      <option value="postedAt">Sort: Newest Posted</option>
                      <option value="scrapedAt">Sort: Newest Scraped</option>
                      <option value="score">Sort: Lead Score</option>
                    </select>

                    {trashMode && currentUser.role === "admin" && (
                      <button
                        type="button"
                        disabled={purgingTrash}
                        onClick={() => void handlePurgeTrash()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        {purgingTrash ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                        Purge &gt; 30 Days
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Sticky Bulk Action Bar */}
              {viewMode === "table" && (selectedIds.length > 0 || selectAllFiltered) && (
                <div className="sticky top-14 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-indigo-200 bg-indigo-50 px-5 py-2.5 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-indigo-900">
                    <span className="rounded-full bg-indigo-600 px-2 py-0.5 font-mono text-[11px] text-white">
                      {selectAllFiltered ? totalFilteredLeads : selectedIds.length}
                    </span>
                    <span>
                      {selectAllFiltered
                        ? `All ${totalFilteredLeads} matching leads selected`
                        : selectedIds.length === 1
                        ? "1 lead selected"
                        : `${selectedIds.length} leads selected`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIds([]);
                        setSelectAllFiltered(false);
                      }}
                      className="ml-2 text-[11px] font-medium text-indigo-700 hover:underline"
                    >
                      Clear selection
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {trashMode ? (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            void handleRestoreLeads(
                              selectAllFiltered
                                ? leads.map((l) => l.id)
                                : selectedIds
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore Selected
                        </button>
                        <button
                          type="button"
                          disabled={purgingTrash}
                          onClick={() =>
                            void handlePurgeTrash(
                              selectAllFiltered
                                ? leads.map((l) => l.id)
                                : selectedIds
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Purge Permanently
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setBulkEmailOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
                        >
                          <Mail className="h-3.5 w-3.5" />
                          Send Bulk Email (
                          {selectAllFiltered
                            ? totalFilteredLeads
                            : selectedIds.length}{" "}
                          selected)
                        </button>

                        <button
                          type="button"
                          disabled={exportingCsv}
                          onClick={() =>
                            void handleExportCsv(
                              selectAllFiltered
                                ? leads.map((l) => l.id)
                                : selectedIds
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm hover:bg-indigo-100/50 disabled:opacity-60"
                        >
                          {exportingCsv ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          Export Selected (CSV)
                        </button>

                        <button
                          type="button"
                          disabled={bulkDeleting}
                          onClick={handleOpenBulkDelete}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-rose-700 disabled:opacity-60"
                        >
                          {bulkDeleting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                          {bulkDeleting ? "Deleting..." : "Delete Selected"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Gmail-style Page-Scoped Selection Banner */}
              {viewMode === "table" &&
                allPageSelected &&
                totalFilteredLeads > currentPageIds.length && (
                  <div className="flex flex-wrap items-center justify-center gap-2 border-b border-amber-200 bg-amber-50/90 px-4 py-2 text-xs text-amber-900">
                    {selectAllFiltered ? (
                      <>
                        <span>
                          All{" "}
                          <strong className="font-semibold">
                            {totalFilteredLeads}
                          </strong>{" "}
                          matching leads are selected.
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedIds([]);
                            setSelectAllFiltered(false);
                          }}
                          className="font-semibold text-indigo-700 hover:underline"
                        >
                          Clear selection
                        </button>
                      </>
                    ) : (
                      <>
                        <span>
                          All{" "}
                          <strong className="font-semibold">
                            {currentPageIds.length}
                          </strong>{" "}
                          leads on this page are selected.
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectAllFiltered(true)}
                          className="font-semibold text-indigo-700 hover:underline"
                        >
                          Select all {totalFilteredLeads} matching leads
                        </button>
                        <span className="text-amber-400">•</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedIds([]);
                            setSelectAllFiltered(false);
                          }}
                          className="font-medium text-slate-600 hover:underline"
                        >
                          Clear selection
                        </button>
                      </>
                    )}
                  </div>
                )}

              {viewMode === "domains" ? (
                <div className="p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-slate-600">
                      Click any Industry Domain card to open the Excel-style Master Lead Table filtered to that sector.
                    </p>
                    {industryDomainFilter !== "ALL" && (
                      <button
                        type="button"
                        onClick={() => {
                          setIndustryDomainFilter("ALL");
                          setViewMode("table");
                        }}
                        className="text-xs font-semibold text-indigo-600 hover:underline"
                      >
                        View All Domains ({kpis.totalActive} leads)
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
                    {CANONICAL_INDUSTRY_DOMAINS.map((domain) => {
                      const count = domainCounts[domain] ?? 0;
                      const isSelectedDomain = industryDomainFilter === domain;
                      return (
                        <button
                          key={domain}
                          type="button"
                          onClick={() => {
                            setIndustryDomainFilter(domain);
                            setViewMode("table");
                          }}
                          className={cn(
                            "flex flex-col justify-between rounded-xl border p-4 text-left transition hover:border-indigo-400 hover:shadow-sm",
                            isSelectedDomain
                              ? "border-indigo-500 bg-indigo-50/50 ring-2 ring-indigo-500/15"
                              : "border-slate-200 bg-white"
                          )}
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <Building2 className="h-4 w-4 text-indigo-600 shrink-0" />
                              <ExternalLink className="h-3.5 w-3.5 text-slate-300" />
                            </div>
                            <h3 className="mt-2.5 text-sm font-semibold text-slate-900 leading-snug">
                              {domain}
                            </h3>
                          </div>
                          <div className="mt-4 pt-2 border-t border-slate-100 text-[11px] font-medium text-slate-500">
                            <span className="font-mono font-semibold text-indigo-700">
                              {count}
                            </span>{" "}
                            {count === 1 ? "lead" : "leads"}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Fixed-Column Excel-Style Table */
                <div className="overflow-x-auto">
                  <table className="w-full table-fixed border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-100/80 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                        <th className="w-[3.5%] border-r border-slate-200 px-3 py-2.5 text-center">
                          <input
                            ref={headerCheckboxRef}
                            type="checkbox"
                            aria-label="Select all leads on this page"
                            checked={allPageSelected}
                            onChange={toggleSelectPage}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                        </th>
                        <th className="w-[17.5%] border-r border-slate-200 px-3.5 py-2.5">
                          Company
                        </th>
                        <th className="w-[20%] border-r border-slate-200 px-3.5 py-2.5">
                          Contact &amp; +91 WhatsApp
                        </th>
                        <th className="w-[14%] border-r border-slate-200 px-3.5 py-2.5">
                          Industry Domain
                        </th>
                        <th className="w-[10%] border-r border-slate-200 px-3.5 py-2.5">
                          Location
                        </th>
                        <th className="w-[11%] border-r border-slate-200 px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() => setSortBy("postedAt")}
                            className={cn(
                              "inline-flex items-center gap-1 hover:text-indigo-700",
                              sortBy === "postedAt" && "text-indigo-700"
                            )}
                          >
                            Posted Date
                            {sortBy === "postedAt" && <span>↓</span>}
                          </button>
                        </th>
                        <th className="w-[10%] border-r border-slate-200 px-3.5 py-2.5">
                          <button
                            type="button"
                            onClick={() => setSortBy("scrapedAt")}
                            className={cn(
                              "inline-flex items-center gap-1 hover:text-indigo-700",
                              sortBy === "scrapedAt" && "text-indigo-700"
                            )}
                          >
                            Scraped Date
                            {sortBy === "scrapedAt" && <span>↓</span>}
                          </button>
                        </th>
                        <th className="w-[7.5%] border-r border-slate-200 px-3.5 py-2.5">
                          Status
                        </th>
                        <th className="w-[6.5%] px-3 py-2.5 text-right">
                          Quick Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white">
                      {loading ? (
                        <tr>
                          <td
                            colSpan={9}
                            className="px-5 py-12 text-center text-xs text-slate-500"
                          >
                            <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
                            Loading B2B hiring leads...
                          </td>
                        </tr>
                      ) : paginatedLeads.length === 0 ? (
                        <tr>
                          <td
                            colSpan={9}
                            className="px-5 py-12 text-center text-xs text-slate-500"
                          >
                            {trashMode
                              ? "Trash is empty. Soft-deleted leads appear here for 30 days."
                              : "No hiring companies match your current filters. Try clearing filters or running a new live discovery scan."}
                          </td>
                        </tr>
                      ) : (
                        paginatedLeads.map((lead) => {
                          const uniquePortals = Array.from(
                            new Set(lead.jobSignals.map((j) => j.portalSource))
                          );
                          const dmWithPhone = lead.decisionMakers.find((d) =>
                            Boolean(d.phoneOrWhatsapp?.trim())
                          );
                          const topDm = dmWithPhone ?? lead.decisionMakers[0];
                          const whatsappDigits = dmWithPhone?.phoneOrWhatsapp
                            ? formatWhatsAppNumber(dmWithPhone.phoneOrWhatsapp)
                            : "";
                          const staticPitch =
                            lead.outreachPitch?.trim() ||
                            buildStaticOutreachTemplate({
                              companyName: lead.companyName,
                              industryDomain: lead.industryDomain,
                              jobTitle: lead.jobSignals[0]?.jobTitle,
                              contactName: topDm?.fullName,
                            });
                          const waHref = whatsappDigits
                            ? `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
                                staticPitch
                              )}`
                            : "";
                          const primaryLocation =
                            lead.jobSignals[0]?.location || "India";
                          const latestJob = lead.jobSignals[0];
                          const postedInfo = formatLeadPostedCell(
                            latestJob?.postedAt,
                            latestJob?.postedTimeframe
                          );
                          const scrapedLabel = formatScrapedDateTime(
                            lead.createdAt || latestJob?.discoveredAt
                          );
                          const isSelected = selectedLead?.id === lead.id;
                          const isChecked = selectedIds.includes(lead.id);

                          return (
                            <tr
                              key={lead.id}
                              onClick={() => setSelectedLead(lead)}
                              className={cn(
                                "cursor-pointer transition hover:bg-indigo-50/40",
                                isSelected && "bg-indigo-50/70",
                                isChecked && !isSelected && "bg-indigo-50/30"
                              )}
                            >
                              <td
                                className="border-r border-slate-100 px-3 py-2.5 align-top text-center"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${lead.companyName}`}
                                  checked={isChecked}
                                  onChange={() => toggleSelectRow(lead.id)}
                                  className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                                />
                              </td>

                              <td className="border-r border-slate-100 px-3.5 py-2.5 align-top">
                                <div className="truncate font-semibold text-slate-900">
                                  {lead.companyName}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                                  <span className="font-mono font-semibold text-slate-700">
                                    {lead.jobSignals.length}{" "}
                                    {lead.jobSignals.length === 1 ? "role" : "roles"}
                                  </span>
                                  {(lead.companySizeLabel || lead.companySize) && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                      {lead.companySizeLabel || lead.companySize}
                                    </span>
                                  )}
                                  {uniquePortals.slice(0, 2).map((portal) => (
                                    <PortalBadge
                                      key={portal}
                                      portal={portal}
                                      size="xs"
                                    />
                                  ))}
                                </div>
                              </td>

                              <td
                                className="border-r border-slate-100 px-3.5 py-2.5 align-top"
                              >
                                {topDm ? (
                                  <div className="space-y-0.5">
                                    <div className="truncate font-medium text-slate-800">
                                      {topDm.fullName}{" "}
                                      <span className="text-[11px] font-normal text-slate-500">
                                        • {topDm.designation}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                                      {topDm.phoneOrWhatsapp ? (
                                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                                          <Phone className="h-3 w-3" />
                                          {topDm.phoneOrWhatsapp}
                                        </span>
                                      ) : topDm.email ? (
                                        <span className="inline-flex items-center gap-1 text-slate-700 truncate max-w-[180px]">
                                          <Mail className="h-3 w-3" />
                                          {topDm.email}
                                        </span>
                                      ) : (
                                        <span className="text-amber-700">
                                          No direct phone/email
                                        </span>
                                      )}
                                    </div>
                                    {topDm.phoneOrWhatsapp && topDm.email && (
                                      <div className="truncate font-mono text-[10px] text-slate-500">
                                        {topDm.email}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[11px] text-amber-700 font-medium">
                                    Use Find Contact in drawer
                                  </span>
                                )}

                                {(() => {
                                  const secEmail =
                                    lead.secondaryEmail ||
                                    topDm?.secondaryEmail ||
                                    null;
                                  const secEmailSource =
                                    lead.secondaryEmailSource ||
                                    topDm?.verificationSource ||
                                    null;
                                  const secPhone =
                                    lead.secondaryPhone ||
                                    topDm?.secondaryPhone ||
                                    null;
                                  const secPhoneSource =
                                    lead.secondaryPhoneSource ||
                                    topDm?.verificationSource ||
                                    null;
                                  const hunterEmail = lead.hunterEmail || null;
                                  const hunterPhone = lead.hunterPhone || null;
                                  const serperEmail = lead.serperEmail || null;
                                  const serperPhone = lead.serperPhone || null;
                                  const getProspectEmail =
                                    lead.getProspectEmail || null;
                                  const getProspectPhone =
                                    lead.getProspectPhone || null;
                                  const showSecEmail =
                                    Boolean(secEmail) &&
                                    !(
                                      secEmail === hunterEmail &&
                                      secEmailSource === "HUNTER"
                                    ) &&
                                    !(
                                      secEmail === serperEmail &&
                                      secEmailSource === "SERPER"
                                    ) &&
                                    !(
                                      secEmail === getProspectEmail &&
                                      secEmailSource === "GETPROSPECT"
                                    );
                                  const showSecPhone =
                                    Boolean(secPhone) &&
                                    !(
                                      secPhone === hunterPhone &&
                                      secPhoneSource === "HUNTER"
                                    ) &&
                                    !(
                                      secPhone === serperPhone &&
                                      secPhoneSource === "SERPER"
                                    ) &&
                                    !(
                                      secPhone === getProspectPhone &&
                                      secPhoneSource === "GETPROSPECT"
                                    );
                                  if (
                                    !showSecEmail &&
                                    !showSecPhone &&
                                    !hunterEmail &&
                                    !hunterPhone &&
                                    !serperEmail &&
                                    !serperPhone &&
                                    !getProspectEmail &&
                                    !getProspectPhone
                                  ) {
                                    return null;
                                  }
                                  const secWaDigits = secPhone
                                    ? formatWhatsAppNumber(secPhone)
                                    : "";
                                  const hunterWaDigits = hunterPhone
                                    ? formatWhatsAppNumber(hunterPhone)
                                    : "";
                                  const serperWaDigits = serperPhone
                                    ? formatWhatsAppNumber(serperPhone)
                                    : "";
                                  const getProspectWaDigits = getProspectPhone
                                    ? formatWhatsAppNumber(getProspectPhone)
                                    : "";

                                  return (
                                    <div
                                      className="mt-1.5 space-y-1 border-t border-slate-100 pt-1.5"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {showSecEmail && secEmail && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-sky-100 px-1 py-0.2 font-semibold text-sky-800">
                                              {secEmailSource === "SIGNALHIRE"
                                                ? "SignalHire"
                                                : secEmailSource === "HUNTER"
                                                ? "Hunter"
                                                : "ContactOut"}
                                            </span>
                                            <span className="truncate font-mono text-slate-700">
                                              {secEmail}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy secondary email"
                                              onClick={() =>
                                                void handleCopyText(secEmail)
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText === secEmail ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              title="Promote to Primary Email"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "email"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "email"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {showSecPhone && secPhone && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-emerald-100 px-1 py-0.2 font-semibold text-emerald-800">
                                              {secPhoneSource === "SIGNALHIRE"
                                                ? "SignalHire"
                                                : secPhoneSource === "HUNTER"
                                                ? "Hunter"
                                                : "ContactOut"}
                                            </span>
                                            <span className="truncate font-mono text-emerald-800 font-semibold">
                                              {secPhone}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy secondary phone"
                                              onClick={() =>
                                                void handleCopyText(secPhone)
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText === secPhone ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            {secWaDigits && (
                                              <a
                                                href={`https://wa.me/${secWaDigits}?text=${encodeURIComponent(
                                                  staticPitch
                                                )}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title={`WhatsApp +${secWaDigits}`}
                                                className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50"
                                              >
                                                <MessageCircle className="h-3 w-3" />
                                              </a>
                                            )}
                                            <button
                                              type="button"
                                              title="Promote to Primary Phone"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "phone"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "phone"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {hunterEmail && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-amber-100 px-1 py-0.2 font-semibold text-amber-800">
                                              Hunter
                                            </span>
                                            <span className="truncate font-mono text-slate-700">
                                              {hunterEmail}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy Hunter email"
                                              onClick={() =>
                                                void handleCopyText(hunterEmail)
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText === hunterEmail ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              title="Promote Hunter Email to Primary"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "hunterEmail"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "hunterEmail"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {hunterPhone && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-amber-100 px-1 py-0.2 font-semibold text-amber-800">
                                              Hunter
                                            </span>
                                            <span className="truncate font-mono font-semibold text-emerald-800">
                                              {hunterPhone}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy Hunter phone"
                                              onClick={() =>
                                                void handleCopyText(hunterPhone)
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText === hunterPhone ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            {hunterWaDigits && (
                                              <a
                                                href={`https://wa.me/${hunterWaDigits}?text=${encodeURIComponent(
                                                  staticPitch
                                                )}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title={`WhatsApp +${hunterWaDigits}`}
                                                className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50"
                                              >
                                                <MessageCircle className="h-3 w-3" />
                                              </a>
                                            )}
                                            <button
                                              type="button"
                                              title="Promote Hunter Phone to Primary"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "hunterPhone"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "hunterPhone"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {serperEmail && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-teal-100 px-1 py-0.2 font-semibold text-teal-800">
                                              Serper
                                            </span>
                                            <span className="truncate font-mono text-slate-700">
                                              {serperEmail}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy Serper email"
                                              onClick={() =>
                                                void handleCopyText(serperEmail)
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText === serperEmail ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              title="Promote Serper Email to Primary"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "serperEmail"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "serperEmail"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {serperPhone && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-teal-100 px-1 py-0.2 font-semibold text-teal-800">
                                              Serper
                                            </span>
                                            <span className="truncate font-mono font-semibold text-emerald-800">
                                              {serperPhone}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy Serper phone"
                                              onClick={() =>
                                                void handleCopyText(serperPhone)
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText === serperPhone ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            {serperWaDigits && (
                                              <a
                                                href={`https://wa.me/${serperWaDigits}?text=${encodeURIComponent(
                                                  staticPitch
                                                )}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title={`WhatsApp +${serperWaDigits}`}
                                                className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50"
                                              >
                                                <MessageCircle className="h-3 w-3" />
                                              </a>
                                            )}
                                            <button
                                              type="button"
                                              title="Promote Serper Phone to Primary"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "serperPhone"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "serperPhone"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {getProspectEmail && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-cyan-100 px-1 py-0.2 font-semibold text-cyan-800">
                                              GetProspect
                                            </span>
                                            <span className="truncate font-mono text-slate-700">
                                              {getProspectEmail}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy GetProspect email"
                                              onClick={() =>
                                                void handleCopyText(
                                                  getProspectEmail
                                                )
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText ===
                                              getProspectEmail ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              title="Promote GetProspect Email to Primary"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "getProspectEmail"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "getProspectEmail"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {getProspectPhone && (
                                        <div className="flex items-center justify-between gap-1 text-[10px]">
                                          <div className="flex min-w-0 items-center gap-1">
                                            <span className="shrink-0 rounded bg-cyan-100 px-1 py-0.2 font-semibold text-cyan-800">
                                              GetProspect
                                            </span>
                                            <span className="truncate font-mono font-semibold text-emerald-800">
                                              {getProspectPhone}
                                            </span>
                                          </div>
                                          <div className="flex shrink-0 items-center gap-0.5">
                                            <button
                                              type="button"
                                              title="Copy GetProspect phone"
                                              onClick={() =>
                                                void handleCopyText(
                                                  getProspectPhone
                                                )
                                              }
                                              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                                            >
                                              {copiedText ===
                                              getProspectPhone ? (
                                                <Check className="h-3 w-3 text-emerald-600" />
                                              ) : (
                                                <Copy className="h-3 w-3" />
                                              )}
                                            </button>
                                            {getProspectWaDigits && (
                                              <a
                                                href={`https://wa.me/${getProspectWaDigits}?text=${encodeURIComponent(
                                                  staticPitch
                                                )}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title={`WhatsApp +${getProspectWaDigits}`}
                                                className="rounded p-0.5 text-emerald-600 hover:bg-emerald-50"
                                              >
                                                <MessageCircle className="h-3 w-3" />
                                              </a>
                                            )}
                                            <button
                                              type="button"
                                              title="Promote GetProspect Phone to Primary"
                                              disabled={
                                                promotingSecondary[lead.id] ===
                                                "getProspectPhone"
                                              }
                                              onClick={() =>
                                                void handlePromoteSecondary(
                                                  lead,
                                                  "getProspectPhone"
                                                )
                                              }
                                              className="rounded p-0.5 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"
                                            >
                                              <ArrowUpRight className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()}
                              </td>

                              <td className="border-r border-slate-100 px-3.5 py-2.5 align-top">
                                <span className="inline-block max-w-full truncate rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                                  {lead.industryDomain}
                                </span>
                                {lead.jobSignals[0] && (
                                  <div className="mt-1 truncate text-[11px] text-slate-500">
                                    {lead.jobSignals[0].jobTitle}
                                  </div>
                                )}
                              </td>

                              <td className="border-r border-slate-100 px-3.5 py-2.5 align-top">
                                <div className="truncate font-medium text-slate-700">
                                  {primaryLocation}
                                </div>
                                {lead.updatedByUser && (
                                  <div className="mt-0.5 truncate text-[10px] text-slate-400">
                                    By {lead.updatedByUser.fullName}
                                  </div>
                                )}
                              </td>

                              <td className="border-r border-slate-100 px-3.5 py-2.5 align-top">
                                <div className="truncate font-medium text-slate-700">
                                  {postedInfo.text}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
                                  {latestJob?.portalSource && (
                                    <span>via {latestJob.portalSource}</span>
                                  )}
                                  {postedInfo.isBuffer && (
                                    <span className="rounded border border-amber-200 bg-amber-50 px-1 py-0.2 font-medium text-amber-700">
                                      +1–3d buffer
                                    </span>
                                  )}
                                </div>
                              </td>

                              <td className="border-r border-slate-100 px-3.5 py-2.5 align-top">
                                <div className="truncate font-mono text-[11px] font-medium text-slate-700">
                                  {scrapedLabel}
                                </div>
                                <div className="mt-0.5 truncate text-[10px] text-slate-400">
                                  Captured
                                </div>
                              </td>

                              <td className="border-r border-slate-100 px-3.5 py-2.5 align-top">
                                <div className="flex flex-col items-start gap-1">
                                  <LeadStatusBadge status={lead.status} />
                                  <LeadScoreBadge score={lead.leadScore} />
                                  <span
                                    title={
                                      lead.lastEmailedAt
                                        ? `Last emailed ${new Date(
                                            lead.lastEmailedAt
                                          ).toLocaleString("en-IN")}`
                                        : "No follow-up emails sent yet"
                                    }
                                    className={cn(
                                      "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                                      (lead.emailsSentCount ?? 0) >= 3
                                        ? "bg-emerald-100 text-emerald-800"
                                        : (lead.emailsSentCount ?? 0) > 0
                                        ? "bg-indigo-100 text-indigo-800"
                                        : "bg-slate-100 text-slate-600"
                                    )}
                                  >
                                    <Mail className="h-2.5 w-2.5" />
                                    {Math.min(lead.emailsSentCount ?? 0, 3)}/3 Sent
                                  </span>
                                </div>
                              </td>

                              <td
                                className="px-3 py-2.5 align-top text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="flex flex-col items-end gap-1.5">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    {trashMode ? (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            void handleRestoreLeads([lead.id])
                                          }
                                          title={`Restore ${lead.companyName}`}
                                          aria-label={`Restore ${lead.companyName}`}
                                          className="inline-flex items-center justify-center rounded-md border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 transition hover:bg-emerald-100"
                                        >
                                          <RotateCcw className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={purgingTrash}
                                          onClick={() =>
                                            void handlePurgeTrash([lead.id])
                                          }
                                          title={`Purge ${lead.companyName} permanently`}
                                          aria-label={`Purge ${lead.companyName}`}
                                          className="inline-flex items-center justify-center rounded-md border border-rose-200 bg-rose-50 p-1.5 text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        {whatsappDigits ? (
                                          <a
                                            href={waHref}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            title={`WhatsApp +${whatsappDigits}`}
                                            className="inline-flex items-center justify-center rounded-md bg-emerald-600 p-1.5 text-white shadow-sm transition hover:bg-emerald-700"
                                          >
                                            <MessageCircle className="h-3.5 w-3.5" />
                                          </a>
                                        ) : (
                                          <button
                                            type="button"
                                            disabled
                                            title="No WhatsApp/phone number available yet"
                                            className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-slate-100 p-1.5 text-slate-400 cursor-not-allowed"
                                          >
                                            <MessageCircle className="h-3.5 w-3.5" />
                                          </button>
                                        )}

                                        <button
                                          type="button"
                                          disabled={removingLeadId === lead.id}
                                          onClick={() => void handleRemoveSingleLead(lead)}
                                          title={`Remove ${lead.companyName}`}
                                          aria-label={`Remove ${lead.companyName}`}
                                          className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                                        >
                                          {removingLeadId === lead.id ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                          ) : (
                                            <Trash2 className="h-3.5 w-3.5" />
                                          )}
                                        </button>
                                      </>
                                    )}
                                  </div>

                                  {!trashMode && (
                                    <div className="inline-flex flex-wrap items-center justify-end gap-1">
                                      {(() => {
                                        const hasContactOut =
                                          lead.secondaryEmailSource ===
                                            "CONTACTOUT" ||
                                          lead.secondaryPhoneSource ===
                                            "CONTACTOUT";
                                        const loadingCo =
                                          enrichingProvider[lead.id] ===
                                          "CONTACTOUT";
                                        return (
                                          <button
                                            type="button"
                                            disabled={
                                              !contactOutConfigured ||
                                              loadingCo
                                            }
                                            title={
                                              !contactOutConfigured
                                                ? "Configure API key in Admin Panel"
                                                : hasContactOut
                                                ? "Verified via ContactOut (click to refresh)"
                                                : "Lookup secondary email/phone via ContactOut"
                                            }
                                            onClick={() =>
                                              void handleEnrichProvider(
                                                lead,
                                                "CONTACTOUT"
                                              )
                                            }
                                            className={cn(
                                              "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition",
                                              !contactOutConfigured
                                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                                                : hasContactOut
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                : "border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
                                            )}
                                          >
                                            {loadingCo ? (
                                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                            ) : hasContactOut ? (
                                              <Check className="h-2.5 w-2.5" />
                                            ) : null}
                                            ContactOut
                                          </button>
                                        );
                                      })()}

                                      {(() => {
                                        const hasSignalHire =
                                          lead.secondaryEmailSource ===
                                            "SIGNALHIRE" ||
                                          lead.secondaryPhoneSource ===
                                            "SIGNALHIRE";
                                        const timedOutSh = Boolean(
                                          timedOutSignalHireIds[lead.id]
                                        );
                                        const pendingSh =
                                          Boolean(
                                            pendingSignalHireIds[lead.id]
                                          ) ||
                                          (Boolean(lead.signalHireRequestId) &&
                                            !timedOutSh);
                                        const loadingSh =
                                          enrichingProvider[lead.id] ===
                                          "SIGNALHIRE";
                                        return (
                                          <button
                                            type="button"
                                            disabled={
                                              !signalHireConfigured ||
                                              loadingSh ||
                                              pendingSh
                                            }
                                            title={
                                              !signalHireConfigured
                                                ? "Configure API key in Admin Panel"
                                                : pendingSh
                                                ? "Awaiting SignalHire callback..."
                                                : timedOutSh
                                                ? "Timed out after 60s — click to retry SignalHire"
                                                : hasSignalHire
                                                ? "Verified via SignalHire (click to refresh)"
                                                : "Lookup secondary email/phone via SignalHire"
                                            }
                                            onClick={() =>
                                              void handleEnrichProvider(
                                                lead,
                                                "SIGNALHIRE"
                                              )
                                            }
                                            className={cn(
                                              "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition",
                                              !signalHireConfigured
                                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                                                : pendingSh
                                                ? "animate-pulse border-amber-200 bg-amber-50 text-amber-700"
                                                : timedOutSh
                                                ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                                                : hasSignalHire
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                : "border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100"
                                            )}
                                          >
                                            {loadingSh ? (
                                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                            ) : hasSignalHire ? (
                                              <Check className="h-2.5 w-2.5" />
                                            ) : null}
                                            {pendingSh
                                              ? "Pending..."
                                              : timedOutSh
                                              ? "Timed out / Retry"
                                              : "SignalHire"}
                                          </button>
                                        );
                                      })()}

                                      {(() => {
                                        const hasHunter =
                                          Boolean(lead.hunterEmail) ||
                                          Boolean(lead.hunterPhone) ||
                                          lead.secondaryEmailSource ===
                                            "HUNTER" ||
                                          lead.secondaryPhoneSource ===
                                            "HUNTER";
                                        const canRunHunter =
                                          hunterConfigured &&
                                          (Boolean(lead.companyName?.trim()) ||
                                            Boolean(lead.website?.trim()));
                                        const loadingHunter =
                                          enrichingProvider[lead.id] ===
                                          "HUNTER";
                                        return (
                                          <button
                                            type="button"
                                            disabled={
                                              !canRunHunter || loadingHunter
                                            }
                                            title={
                                              !hunterConfigured
                                                ? "Configure API key in Admin Panel"
                                                : !lead.companyName?.trim() &&
                                                  !lead.website?.trim()
                                                ? "Requires company name or website"
                                                : hasHunter
                                                ? "Verified via Hunter.io (click to refresh)"
                                                : "Lookup email via Hunter.io (company & designation)"
                                            }
                                            onClick={() =>
                                              void handleEnrichProvider(
                                                lead,
                                                "HUNTER"
                                              )
                                            }
                                            className={cn(
                                              "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition",
                                              !canRunHunter
                                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                                                : hasHunter
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                            )}
                                          >
                                            {loadingHunter ? (
                                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                            ) : hasHunter ? (
                                              <Check className="h-2.5 w-2.5" />
                                            ) : null}
                                            Hunter
                                          </button>
                                        );
                                      })()}

                                      {(() => {
                                        const hasSerper =
                                          Boolean(lead.serperPhone) ||
                                          Boolean(lead.serperEmail) ||
                                          lead.secondaryEmailSource ===
                                            "SERPER" ||
                                          lead.secondaryPhoneSource ===
                                            "SERPER";
                                        const canRunSerper =
                                          serperConfigured &&
                                          (Boolean(lead.companyName?.trim()) ||
                                            Boolean(lead.website?.trim()));
                                        const loadingSerper =
                                          enrichingProvider[lead.id] ===
                                          "SERPER";
                                        return (
                                          <button
                                            type="button"
                                            disabled={
                                              !canRunSerper || loadingSerper
                                            }
                                            title={
                                              !serperConfigured
                                                ? "Configure API key in Admin Panel"
                                                : !lead.companyName?.trim() &&
                                                  !lead.website?.trim()
                                                ? "Requires company name or website"
                                                : hasSerper
                                                ? "Verified via Serper.dev (click to refresh)"
                                                : "Lookup Indian SME phone & email via Serper.dev"
                                            }
                                            onClick={() =>
                                              void handleEnrichProvider(
                                                lead,
                                                "SERPER"
                                              )
                                            }
                                            className={cn(
                                              "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition",
                                              !canRunSerper
                                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                                                : hasSerper
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                : "border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100"
                                            )}
                                          >
                                            {loadingSerper ? (
                                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                            ) : hasSerper ? (
                                              <Check className="h-2.5 w-2.5" />
                                            ) : null}
                                            Serper
                                          </button>
                                        );
                                      })()}

                                      {(() => {
                                        const hasGetProspect =
                                          Boolean(lead.getProspectEmail) ||
                                          Boolean(lead.getProspectPhone) ||
                                          lead.secondaryEmailSource ===
                                            "GETPROSPECT" ||
                                          lead.secondaryPhoneSource ===
                                            "GETPROSPECT";
                                        const canRunGetProspect =
                                          getProspectConfigured &&
                                          (Boolean(lead.companyName?.trim()) ||
                                            Boolean(lead.website?.trim()) ||
                                            Boolean(lead.domain?.trim()));
                                        const loadingGp =
                                          enrichingProvider[lead.id] ===
                                          "GETPROSPECT";
                                        return (
                                          <button
                                            type="button"
                                            disabled={
                                              !canRunGetProspect || loadingGp
                                            }
                                            title={
                                              !getProspectConfigured
                                                ? "Configure API key in Admin Panel"
                                                : !lead.companyName?.trim() &&
                                                  !lead.website?.trim() &&
                                                  !lead.domain?.trim()
                                                ? "Requires company name, domain, or website"
                                                : hasGetProspect
                                                ? "Verified via GetProspect (click to refresh)"
                                                : "Lookup decision-maker email & phone via GetProspect"
                                            }
                                            onClick={() =>
                                              void handleEnrichProvider(
                                                lead,
                                                "GETPROSPECT"
                                              )
                                            }
                                            className={cn(
                                              "inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-semibold transition",
                                              !canRunGetProspect
                                                ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                                                : hasGetProspect
                                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                                : "border-cyan-200 bg-cyan-50 text-cyan-800 hover:bg-cyan-100"
                                            )}
                                          >
                                            {loadingGp ? (
                                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                                            ) : hasGetProspect ? (
                                              <Check className="h-2.5 w-2.5" />
                                            ) : null}
                                            GetProspect
                                          </button>
                                        );
                                      })()}
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>

                  {/* Pagination Footer */}
                  {totalFilteredLeads > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
                      <div className="flex items-center gap-3">
                        <span>
                          Showing{" "}
                          <strong className="font-mono text-slate-800">
                            {(page - 1) * pageSize + 1}
                          </strong>
                          –
                          <strong className="font-mono text-slate-800">
                            {Math.min(page * pageSize, totalFilteredLeads)}
                          </strong>{" "}
                          of{" "}
                          <strong className="font-mono text-slate-800">
                            {totalFilteredLeads}
                          </strong>{" "}
                          {trashMode ? "deleted leads" : "leads"}
                        </span>
                        <label className="inline-flex items-center gap-1.5">
                          <span>Rows:</span>
                          <select
                            value={pageSize}
                            onChange={(e) => setPageSize(Number(e.target.value))}
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                          >
                            <option value={25}>25</option>
                            <option value={50}>50</option>
                            <option value={100}>100</option>
                          </select>
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={page <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                          Prev
                        </button>
                        <span className="font-mono text-[11px] font-semibold text-slate-700">
                          Page {page} / {totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={page >= totalPages}
                          onClick={() =>
                            setPage((p) => Math.min(totalPages, p + 1))
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                        >
                          Next
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        ) : (
          <CampaignsBlacklistManager
            campaigns={campaigns}
            blacklistedLeads={blacklistedLeads}
            onRefresh={refreshAll}
            onQuotaUpdated={refreshCurrentUser}
          />
        )}
      </main>

      {/* Right Slide-Over Dossier Drawer */}
      <LeadDossierDrawer
        lead={selectedLead}
        selectedModel={selectedModel}
        remainingCredits={currentUser.remaining_credits}
        dailyApiLimit={currentUser.daily_api_limit}
        onClose={() => setSelectedLead(null)}
        onLeadUpdated={handleLeadUpdated}
        onLeadBlacklisted={handleLeadBlacklisted}
        onQuotaUpdated={refreshCurrentUser}
      />

      {/* Bulk Email Modal */}
      <BulkEmailModal
        isOpen={bulkEmailOpen}
        selectedLeads={
          selectAllFiltered
            ? leads
            : leads.filter((lead) => selectedIds.includes(lead.id))
        }
        onClose={() => setBulkEmailOpen(false)}
        onCompleted={async () => {
          setSelectedIds([]);
          setSelectAllFiltered(false);
          await refreshAll();
        }}
      />

      {/* Confirm Bulk Deletion Modal */}
      {deleteModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form
            onSubmit={(e) => void handleConfirmBulkDelete(e)}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose-100 text-rose-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Confirm Bulk Deletion
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  You are about to move{" "}
                  <strong className="font-semibold text-slate-900">
                    {selectAllFiltered ? totalFilteredLeads : selectedIds.length}
                  </strong>{" "}
                  selected lead(s) to Trash. Enter your account password to
                  confirm.
                </p>
              </div>
            </div>

            <div className="mt-4">
              <label
                htmlFor="bulk-delete-password"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-600"
              >
                Account Password
              </label>
              <input
                id="bulk-delete-password"
                type="password"
                autoFocus
                value={deletePassword}
                onChange={(e) => {
                  setDeletePassword(e.target.value);
                  if (deletePasswordError) setDeletePasswordError(null);
                }}
                placeholder="Enter your password..."
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
              />
              {deletePasswordError && (
                <p className="mt-1.5 text-xs font-medium text-rose-600">
                  {deletePasswordError}
                </p>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => {
                  setDeleteModalOpen(false);
                  setDeletePassword("");
                  setDeletePasswordError(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={bulkDeleting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {bulkDeleting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
                {bulkDeleting ? "Deleting..." : "Confirm Delete"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 20-Second Undo Soft-Delete Toast */}
      {undoState && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs text-white shadow-2xl">
          <span className="font-medium">
            Moved{" "}
            <strong className="font-mono">{undoState.deletedCount}</strong>{" "}
            lead(s) to Trash.
          </span>
          <button
            type="button"
            disabled={restoringUndo}
            onClick={() => void handleRestoreLeads(undoState.deletedIds, true)}
            className="inline-flex items-center gap-1 rounded-md bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
          >
            {restoringUndo ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RotateCcw className="h-3 w-3" />
            )}
            Undo
          </button>
          <button
            type="button"
            onClick={() => setUndoState(null)}
            aria-label="Dismiss"
            className="text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Restore / Enrich Confirmation Toast */}
      {restoredToast && (
        <div className="fixed bottom-5 left-5 z-50 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-800 shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span>{restoredToast}</span>
          <button
            type="button"
            onClick={() => setRestoredToast(null)}
            className="ml-1 text-emerald-600 hover:text-emerald-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Provider / Action Error Toast */}
      {errorToast && (
        <div className="fixed bottom-5 left-5 z-50 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800 shadow-lg">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{errorToast}</span>
          <button
            type="button"
            onClick={() => setErrorToast(null)}
            className="ml-1 text-rose-600 hover:text-rose-900"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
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
