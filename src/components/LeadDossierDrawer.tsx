"use client";

import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  Briefcase,
  Building2,
  Check,
  Copy,
  ExternalLink,
  Flame,
  Globe,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { LinkedInIcon } from "@/components/LinkedInIcon";
import type { CompanyLeadDTO, LeadStatus } from "@/types/leads";
import { PortalBadge } from "@/components/PortalBadge";
import { LeadScoreBadge, LeadStatusBadge } from "@/components/LeadStatusBadge";
import {
  buildSeniorLeaderLinkedInSearchUrl,
  formatWhatsAppNumber,
  isValidDirectLinkedInProfileUrl,
} from "@/lib/normalize";
import {
  FOLLOWUP_STEP_TEMPLATES,
  renderOutreachTemplate,
} from "@/lib/emailTemplates";
import { buildStaticOutreachTemplate } from "@/lib/industryDomains";
import {
  STATUS_OPTIONS,
  cn,
  formatRelativeDate,
  type GeminiFlashModelId,
} from "@/lib/utils";

interface LeadDossierDrawerProps {
  lead: CompanyLeadDTO | null;
  selectedModel: GeminiFlashModelId;
  remainingCredits: number | null;
  dailyApiLimit: number;
  onClose: () => void;
  onLeadUpdated: (updated: CompanyLeadDTO) => void;
  onLeadBlacklisted: (id: string) => void;
  onQuotaUpdated?: () => Promise<void>;
}

function getEmailBadgeLabel(status: string | null | undefined): string {
  switch (status?.toLowerCase()) {
    case "apify_verified":
      return "Apify Verified";
    case "scraped_verified":
      return "Website Verified";
    case "smtp_verified":
      return "SMTP Verified";
    case "verified":
      return "Verified";
    case "mx_valid":
      return "MX Valid";
    default:
      return "Unverified";
  }
}

function isPositiveEmailStatus(status: string | null | undefined): boolean {
  const s = status?.toLowerCase() ?? "";
  return (
    s === "apify_verified" ||
    s === "scraped_verified" ||
    s === "smtp_verified" ||
    s === "verified"
  );
}

export function LeadDossierDrawer({
  lead,
  selectedModel,
  remainingCredits,
  dailyApiLimit,
  onClose,
  onLeadUpdated,
  onLeadBlacklisted,
  onQuotaUpdated,
}: LeadDossierDrawerProps) {
  const [pitchDraft, setPitchDraft] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [isSavingPitch, setIsSavingPitch] = useState(false);
  const [isGeneratingPitch, setIsGeneratingPitch] = useState(false);
  const [isEnrichingApollo, setIsEnrichingApollo] = useState(false);
  const [isRetryingApify, setIsRetryingApify] = useState(false);
  const [confirmApolloOpen, setConfirmApolloOpen] = useState(false);
  const [includePhoneReveal, setIncludePhoneReveal] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isBlacklisting, setIsBlacklisting] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [atsExportJson, setAtsExportJson] = useState<string | null>(null);
  const [activeFollowupStep, setActiveFollowupStep] = useState<1 | 2 | 3>(1);
  const [followupRecipient, setFollowupRecipient] = useState("");
  const [followupSubject, setFollowupSubject] = useState("");
  const [followupBody, setFollowupBody] = useState("");
  const [isSendingFollowup, setIsSendingFollowup] = useState(false);

  useEffect(() => {
    if (lead) {
      const savedPitch = lead.outreachPitch?.trim();
      setPitchDraft(
        savedPitch
          ? savedPitch
          : buildStaticOutreachTemplate({
              companyName: lead.companyName,
              industryDomain: lead.industryDomain,
              jobTitle: lead.jobSignals[0]?.jobTitle,
              contactName: lead.decisionMakers[0]?.fullName,
            })
      );
      setActionNotice(null);
      setAtsExportJson(null);
      setConfirmApolloOpen(false);
      setIncludePhoneReveal(false);

      const gmailDm = lead.decisionMakers.find((d) =>
        d.email?.toLowerCase().endsWith("@gmail.com")
      );
      const anyEmailDm = lead.decisionMakers.find((d) =>
        Boolean(d.email?.trim())
      );
      setFollowupRecipient(
        gmailDm?.email?.trim() || anyEmailDm?.email?.trim() || ""
      );

      const sentSteps = new Set(
        (lead.outreachLogs ?? [])
          .filter((l) => l.status === "SENT")
          .map((l) => l.stepNumber)
      );
      const nextStep: 1 | 2 | 3 = !sentSteps.has(1)
        ? 1
        : !sentSteps.has(2)
        ? 2
        : 3;
      setActiveFollowupStep(nextStep);
      const tpl =
        FOLLOWUP_STEP_TEMPLATES.find((t) => t.stepNumber === nextStep) ??
        FOLLOWUP_STEP_TEMPLATES[0];
      const vars = {
        companyName: lead.companyName,
        contactName: lead.decisionMakers[0]?.fullName ?? null,
        jobTitle: lead.jobSignals[0]?.jobTitle ?? null,
        industryDomain: lead.industryDomain,
        location: lead.jobSignals[0]?.location ?? "India",
      };
      setFollowupSubject(renderOutreachTemplate(tpl.subjectTemplate, vars));
      setFollowupBody(renderOutreachTemplate(tpl.bodyTemplate, vars));
    }
  }, [lead]);

  // Auto-poll lead when any decision maker has PENDING_WEBHOOK phone reveal
  useEffect(() => {
    if (!lead) return;
    const hasPending = lead.decisionMakers.some(
      (dm) => dm.phoneRevealStatus === "PENDING_WEBHOOK"
    );
    if (!hasPending) return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/leads/${lead.id}`);
        const data = await res.json();
        if (res.ok && data.lead) {
          onLeadUpdated(data.lead);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 3000);

    return () => clearInterval(timer);
  }, [lead, onLeadUpdated]);

  if (!lead) return null;

  const leadHasDirectContact = lead.decisionMakers.some(
    (dm) => Boolean(dm.email?.trim()) || Boolean(dm.phoneOrWhatsapp?.trim())
  );
  const isFinalMissedContact =
    lead.apifyDeepScanStatus === "FAILED_OR_EMPTY" && !leadHasDirectContact;

  const primaryDm = lead.decisionMakers[0] ?? null;
  const whatsappNumber = primaryDm?.phoneOrWhatsapp
    ? formatWhatsAppNumber(primaryDm.phoneOrWhatsapp)
    : "";
  const whatsappHref = whatsappNumber
    ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(pitchDraft)}`
    : `https://wa.me/?text=${encodeURIComponent(pitchDraft)}`;

  const emailSubject = `Pre-vetted candidates for ${
    lead.jobSignals[0]?.jobTitle ?? "your active openings"
  } at ${lead.companyName}`;
  const mailtoHref = `mailto:${encodeURIComponent(
    primaryDm?.email ?? ""
  )}?subject=${encodeURIComponent(emailSubject)}&body=${encodeURIComponent(
    pitchDraft
  )}`;

  const handleCopy = async (text: string, key: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleStatusChange = async (nextStatus: LeadStatus) => {
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json();
      if (res.ok && data.lead) {
        onLeadUpdated(data.lead);
        setActionNotice(`Status updated to ${nextStatus}.`);
      }
    } catch {
      setActionNotice("Failed to update status.");
    }
  };

  const handleSavePitch = async () => {
    setIsSavingPitch(true);
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outreachPitch: pitchDraft }),
      });
      const data = await res.json();
      if (res.ok && data.lead) {
        onLeadUpdated(data.lead);
        setActionNotice("Outreach pitch saved.");
      }
    } finally {
      setIsSavingPitch(false);
    }
  };

  const handleGenerateAiPitch = async () => {
    setIsGeneratingPitch(true);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/generate-pitch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: selectedModel }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate AI pitch.");
      }
      if (data.outreachPitch) {
        setPitchDraft(data.outreachPitch);
      }
      if (data.lead) {
        onLeadUpdated(data.lead);
      }
      if (onQuotaUpdated) void onQuotaUpdated();
      setActionNotice(
        `AI pitch generated with ${data.model ?? selectedModel} (1 credit used).`
      );
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : "Failed to generate AI pitch."
      );
    } finally {
      setIsGeneratingPitch(false);
    }
  };

  const handleManualApolloEnrich = async () => {
    setIsEnrichingApollo(true);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/enrich-apollo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: selectedModel,
          includePhoneReveal,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Apollo enrichment failed.");
      }
      setConfirmApolloOpen(false);
      if (onQuotaUpdated) void onQuotaUpdated();
      if (data.lead) {
        onLeadUpdated(data.lead);
        setPitchDraft(
          data.lead.outreachPitch?.trim()
            ? data.lead.outreachPitch
            : buildStaticOutreachTemplate({
                companyName: data.lead.companyName,
                industryDomain: data.lead.industryDomain,
                jobTitle: data.lead.jobSignals?.[0]?.jobTitle,
                contactName: data.lead.decisionMakers?.[0]?.fullName,
              })
        );
        if (data.warning) {
          setActionNotice(data.warning);
        } else if (data.phoneRevealResult?.warning) {
          setActionNotice(
            `Apollo enrichment complete (+${data.decisionMakersAdded} contact(s)). ${data.phoneRevealResult.warning}`
          );
        } else {
          setActionNotice(
            `Apollo enrichment complete (+${data.decisionMakersAdded} contact(s), Score: ${data.leadScore}/100).`
          );
        }
      }
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : "Failed to enrich contacts via Apollo."
      );
    } finally {
      setIsEnrichingApollo(false);
    }
  };

  const handleRetryApify = async () => {
    setIsRetryingApify(true);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/retry-apify`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Contact lookup failed.");
      }
      if (onQuotaUpdated) void onQuotaUpdated();
      if (data.lead) {
        onLeadUpdated(data.lead);
      }
      if (data.hasDirectContact) {
        setActionNotice(
          "Contact lookup succeeded and recovered direct HR contact details."
        );
      } else {
        setActionNotice(
          data.error || "Lookup completed but still found no direct contact."
        );
      }
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : "Failed to run contact lookup."
      );
    } finally {
      setIsRetryingApify(false);
    }
  };

  const handleExportToAts = async () => {
    setIsExporting(true);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/leads/${lead.id}/export-to-ats`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "ATS export failed.");
      }
      if (data.lead) {
        onLeadUpdated(data.lead);
      }
      setAtsExportJson(JSON.stringify(data.atsPayload, null, 2));
      setActionNotice(
        "Marked as Client (CONVERTED_TO_CLIENT) and generated ATS export payload."
      );
    } catch (err) {
      setActionNotice(
        err instanceof Error ? err.message : "Failed to push to HR ATS."
      );
    } finally {
      setIsExporting(false);
    }
  };

  const handleBlacklist = async () => {
    setIsBlacklisting(true);
    try {
      const res = await fetch(`/api/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isBlacklisted: true, isConsultancy: true }),
      });
      if (res.ok) {
        onLeadBlacklisted(lead.id);
      }
    } finally {
      setIsBlacklisting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/35 backdrop-blur-[1px]">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl border-l border-slate-200">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4 bg-slate-50/70">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold text-slate-900 truncate">
                {lead.companyName}
              </h2>
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                {lead.industryDomain}
              </span>
              <LeadScoreBadge score={lead.leadScore} />
              <LeadStatusBadge status={lead.status} />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
              {lead.industry && (
                <span className="inline-flex items-center gap-1">
                  <Building2 className="h-3.5 w-3.5" />
                  {lead.industry}
                </span>
              )}
              {lead.companySize && <span>• {lead.companySize}</span>}
              {lead.website && (
                <a
                  href={lead.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-600 hover:underline font-medium"
                >
                  <Globe className="h-3.5 w-3.5" />
                  Website
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              value={lead.status}
              onChange={(e) => handleStatusChange(e.target.value as LeadStatus)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none"
              aria-label="Lead Status"
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
              aria-label="Close lead dossier"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {actionNotice && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-800">
              {actionNotice}
            </div>
          )}

          {/* Company & Job Signals */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Briefcase className="h-4 w-4 text-indigo-600" />
                Active Job Signals ({lead.jobSignals.length})
              </h3>
            </div>

            <div className="space-y-2.5">
              {lead.jobSignals.map((job) => (
                <div
                  key={job.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 hover:border-slate-300 transition"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="font-semibold text-sm text-slate-900">
                        {job.jobTitle}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <PortalBadge portal={job.portalSource} size="xs" />
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {job.location}
                        </span>
                        {job.postedAt ? (
                          <span className="font-medium text-slate-700">
                            • Posted{" "}
                            {new Date(job.postedAt).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        ) : job.postedTimeframe ? (
                          <span>• {job.postedTimeframe}</span>
                        ) : null}
                        {job.salaryText && (
                          <span className="text-emerald-700 font-medium">
                            • {job.salaryText}
                          </span>
                        )}
                        {job.jobPosterName && (
                          <span className="text-indigo-700 font-medium">
                            • Poster: {job.jobPosterName}
                          </span>
                        )}
                        <span className="text-[11px] text-slate-400">
                          • Discovered {formatRelativeDate(job.discoveredAt)}
                        </span>
                      </div>
                    </div>

                    <a
                      href={job.jobUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200"
                    >
                      Source URL
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>

                  {job.urgencySignals && (
                    <div className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 border border-rose-200">
                      <Flame className="h-3 w-3" />
                      {job.urgencySignals}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Decision Makers Card */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <UserCheck className="h-4 w-4 text-emerald-600" />
                HR &amp; Decision Makers ({lead.decisionMakers.length})
              </h3>

              {/* Manual Contact Lookup ("Find Contact") — never auto-runs on drawer open */}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRetryApify()}
                  disabled={isRetryingApify || isEnrichingApollo}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    className={cn(
                      "h-3 w-3",
                      isRetryingApify && "animate-spin"
                    )}
                  />
                  {isRetryingApify ? "Looking up..." : "Find Contact (1 credit)"}
                </button>

                {isFinalMissedContact && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setConfirmApolloOpen((p) => !p)}
                      disabled={isEnrichingApollo || isRetryingApify}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-60"
                    >
                      {isEnrichingApollo ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-amber-700" />
                      )}
                      Enrich with Apollo
                    </button>

                    {confirmApolloOpen && (
                      <div
                        role="dialog"
                        aria-label="Confirm manual Apollo enrichment"
                        className="absolute right-0 top-full z-20 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl space-y-3"
                      >
                        <div className="text-xs font-semibold text-slate-900">
                          Run manual Apollo lookup for {lead.companyName}?
                        </div>
                        <p className="text-[11px] leading-relaxed text-slate-600">
                          Steps 1-4 (including Gemini web search &amp; Apify LinkedIn profile) found no direct contact. Consumes 1 daily API credit.
                        </p>

                        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-700">
                          <input
                            type="checkbox"
                            checked={includePhoneReveal}
                            onChange={(e) =>
                              setIncludePhoneReveal(e.target.checked)
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                          />
                          <span>Include mobile reveal (extra Apollo credit)</span>
                        </label>

                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmApolloOpen(false)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isEnrichingApollo}
                            onClick={() => void handleManualApolloEnrich()}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                          >
                            {isEnrichingApollo ? (
                              <>
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Enriching...
                              </>
                            ) : (
                              "Run Apollo"
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {isFinalMissedContact && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-3 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    Automated Apify enrichment found no direct contact
                  </div>
                  {lead.apifyDeepScanError && (
                    <div className="mt-0.5 text-[11px] text-amber-800">
                      {lead.apifyDeepScanError}
                    </div>
                  )}
                </div>
              </div>
            )}

            {lead.decisionMakers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
                {isFinalMissedContact
                  ? "No HR contacts recovered after Apify Tiers 1 & 2. Use Enrich with Apollo above or Retry Apify."
                  : "Apify Tier 1 & Tier 2 enrichment has not returned contacts for this lead yet."}
              </div>
            ) : (
              <div className="space-y-2.5">
                {lead.decisionMakers.map((dm) => {
                  const verifiedUrl = isValidDirectLinkedInProfileUrl(
                    dm.linkedinProfileUrl
                  );
                  const linkedinHref =
                    verifiedUrl ||
                    buildSeniorLeaderLinkedInSearchUrl(lead.companyName);

                  return (
                    <div
                      key={dm.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-sm text-slate-900">
                            {dm.fullName}
                          </div>
                          <div className="text-xs text-slate-600">
                            {dm.designation}
                          </div>
                        </div>
                        <a
                          href={linkedinHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-100"
                        >
                          <LinkedInIcon className="h-3.5 w-3.5" />
                          {verifiedUrl ? "Profile" : "LinkedIn Search"}
                        </a>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="truncate text-slate-700 font-mono">
                              {dm.email || "No direct email found"}
                            </span>
                            {dm.email && dm.emailStatus && (
                              <span
                                className={cn(
                                  "inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold border",
                                  isPositiveEmailStatus(dm.emailStatus)
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    : dm.emailStatus === "mx_valid"
                                    ? "bg-sky-50 text-sky-700 border-sky-200"
                                    : "bg-slate-100 text-slate-500 border-slate-200"
                                )}
                              >
                                <ShieldCheck className="h-2.5 w-2.5" />
                                {getEmailBadgeLabel(dm.emailStatus)}
                              </span>
                            )}
                          </div>
                          {dm.email && (
                            <button
                              type="button"
                              onClick={() => handleCopy(dm.email!, `email-${dm.id}`)}
                              className="shrink-0 text-slate-400 hover:text-indigo-600"
                              title="Copy email"
                            >
                              {copiedKey === `email-${dm.id}` ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
                          {dm.phoneOrWhatsapp ? (
                            <>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="truncate text-slate-700 font-mono">
                                  {dm.phoneOrWhatsapp}
                                </span>
                                {dm.phoneSource && (
                                  <span className="shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700">
                                    {dm.phoneSource === "APIFY_LINKEDIN_ENRICHER"
                                      ? "Apify"
                                      : dm.phoneSource === "WEBSITE_CRAWL"
                                      ? "Website"
                                      : dm.phoneSource}
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopy(dm.phoneOrWhatsapp!, `phone-${dm.id}`)
                                }
                                className="shrink-0 text-slate-400 hover:text-indigo-600"
                                title="Copy phone"
                              >
                                {copiedKey === `phone-${dm.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </>
                          ) : dm.phoneRevealStatus === "PENDING_WEBHOOK" ? (
                            <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              Fetching phone via Apollo...
                            </span>
                          ) : (
                            <span className="text-slate-400 font-mono">
                              No direct phone found
                            </span>
                          )}
                        </div>
                      </div>

                      {dm.confidenceNote && (
                        <p className="text-[11px] text-slate-500">
                          Source: {dm.confidenceNote}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3-Step Follow-Up Email Sequence */}
          <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Mail className="h-4 w-4 text-indigo-600" />
                  Follow-Up Emails (3 Steps)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Track and dispatch sequential 3-step outreach directly from your Admin-configured sender email.
                </p>
              </div>
              <span
                className={cn(
                  "rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold",
                  (lead.emailsSentCount ?? 0) > 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-100 text-slate-600"
                )}
              >
                {Math.min(lead.emailsSentCount ?? 0, 3)}/3 Sent
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {FOLLOWUP_STEP_TEMPLATES.map((tpl) => {
                const sentLog = (lead.outreachLogs ?? []).find(
                  (l) => l.stepNumber === tpl.stepNumber && l.status === "SENT"
                );
                const selected = activeFollowupStep === tpl.stepNumber;
                return (
                  <button
                    key={tpl.stepNumber}
                    type="button"
                    onClick={() => {
                      setActiveFollowupStep(tpl.stepNumber);
                      if (sentLog) {
                        setFollowupSubject(sentLog.subject);
                        setFollowupBody(sentLog.body);
                      } else {
                        const vars = {
                          companyName: lead.companyName,
                          contactName: lead.decisionMakers[0]?.fullName ?? null,
                          jobTitle: lead.jobSignals[0]?.jobTitle ?? null,
                          industryDomain: lead.industryDomain,
                          location: lead.jobSignals[0]?.location ?? "India",
                        };
                        setFollowupSubject(
                          renderOutreachTemplate(tpl.subjectTemplate, vars)
                        );
                        setFollowupBody(
                          renderOutreachTemplate(tpl.bodyTemplate, vars)
                        );
                      }
                    }}
                    className={cn(
                      "rounded-lg border p-2.5 text-left transition",
                      selected
                        ? "border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/20"
                        : "border-slate-200 bg-slate-50/70 hover:bg-slate-100"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-slate-900">
                        {tpl.shortTitle}
                      </span>
                      {sentLog && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-800">
                          Sent
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 truncate">
                      {sentLog
                        ? `Sent on ${new Date(sentLog.sentAt).toLocaleDateString("en-IN", {
                            month: "short",
                            day: "numeric",
                          })}`
                        : tpl.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Recipient Email
                </label>
                <input
                  type="email"
                  value={followupRecipient}
                  onChange={(e) => setFollowupRecipient(e.target.value)}
                  placeholder="founder@company.com or hr@gmail.com"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Email Subject
                </label>
                <input
                  type="text"
                  value={followupSubject}
                  onChange={(e) => setFollowupSubject(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <textarea
              rows={5}
              value={followupBody}
              onChange={(e) => setFollowupBody(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800 leading-relaxed focus:border-indigo-500 focus:bg-white focus:outline-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                {lead.lastEmailedAt
                  ? `Last emailed ${formatRelativeDate(lead.lastEmailedAt)}`
                  : "No follow-up email sent yet"}
              </span>
              <button
                type="button"
                disabled={isSendingFollowup || !followupRecipient.trim()}
                onClick={async () => {
                  setIsSendingFollowup(true);
                  setActionNotice(null);
                  try {
                    const res = await fetch(
                      `/api/leads/${lead.id}/send-followup`,
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          stepNumber: activeFollowupStep,
                          recipientEmail: followupRecipient.trim(),
                          subject: followupSubject,
                          body: followupBody,
                        }),
                      }
                    );
                    const data = await res.json();
                    if (data.lead) {
                      onLeadUpdated(data.lead);
                    }
                    if (!res.ok) {
                      setActionNotice(
                        data.error || "Failed to send follow-up email."
                      );
                      return;
                    }
                    setActionNotice(
                      `Follow-Up ${activeFollowupStep} sent to ${followupRecipient.trim()}.`
                    );
                  } catch {
                    setActionNotice("Network error while sending follow-up email.");
                  } finally {
                    setIsSendingFollowup(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50"
              >
                {isSendingFollowup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {isSendingFollowup
                  ? "Sending..."
                  : `Send Follow-Up ${activeFollowupStep}`}
              </button>
            </div>
          </section>

          {/* One-Click Outreach Box */}
          <section className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Sparkles className="h-4 w-4 text-indigo-600" />
                  One-Click B2B Outreach Pitch
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Pre-filled with a zero-token static template. Click Generate AI Pitch to tailor it via Gemini.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleGenerateAiPitch()}
                  disabled={
                    isGeneratingPitch ||
                    (dailyApiLimit >= 0 && (remainingCredits ?? 0) < 1)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 shadow-sm hover:bg-indigo-50 disabled:opacity-50"
                >
                  {isGeneratingPitch ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {isGeneratingPitch
                    ? "Generating..."
                    : `Generate AI Pitch (${
                        dailyApiLimit < 0
                          ? "Unlimited"
                          : `${remainingCredits ?? 0}/${dailyApiLimit} left • 1 credit`
                      })`}
                </button>
                <button
                  type="button"
                  onClick={handleSavePitch}
                  disabled={isSavingPitch}
                  className="text-xs font-medium text-indigo-700 hover:underline disabled:opacity-50"
                >
                  {isSavingPitch ? "Saving..." : "Save edits"}
                </button>
              </div>
            </div>

            <textarea
              rows={4}
              value={pitchDraft}
              onChange={(e) => setPitchDraft(e.target.value)}
              placeholder="AI-generated 3-sentence personalized recruitment pitch..."
              className="w-full rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-800 leading-relaxed focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/15"
            />

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => {
                  if (lead.status === "NEW") void handleStatusChange("CONTACTED");
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
              >
                <MessageCircle className="h-4 w-4" />
                Send via WhatsApp
              </a>

              <a
                href={mailtoHref}
                onClick={() => {
                  if (lead.status === "NEW") void handleStatusChange("CONTACTED");
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-slate-800"
              >
                <Mail className="h-4 w-4" />
                Send via Email
              </a>

              <button
                type="button"
                onClick={handleExportToAts}
                disabled={isExporting}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
              >
                {isExporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Push to HR ATS Clients
              </button>
            </div>

            {atsExportJson && (
              <div className="mt-3 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>
                    ATS Webhook / JSON Export (/api/leads/{lead.id}/export-to-ats)
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(atsExportJson, "ats-json")}
                    className="inline-flex items-center gap-1 text-indigo-600 hover:underline"
                  >
                    {copiedKey === "ats-json" ? "Copied!" : "Copy JSON"}
                  </button>
                </div>
                <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] text-emerald-300">
                  {atsExportJson}
                </pre>
              </div>
            )}
          </section>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <div className="text-xs text-slate-500">
            <span>Updated {formatRelativeDate(lead.updatedAt)}</span>
            {lead.updatedByUser && (
              <span> by {lead.updatedByUser.fullName}</span>
            )}
            {lead.createdByUser && (
              <span className="text-slate-400">
                {" "}
                • Created by {lead.createdByUser.fullName}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleBlacklist}
            disabled={isBlacklisting}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            )}
          >
            <Ban className="h-3.5 w-3.5" />
            {isBlacklisting
              ? "Blacklisting..."
              : "Blacklist / Mark as Consultancy"}
          </button>
        </div>
      </div>
    </div>
  );
}
