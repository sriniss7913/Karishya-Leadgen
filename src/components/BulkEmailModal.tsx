"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  Send,
  X,
} from "lucide-react";
import type { CompanyLeadDTO } from "@/types/leads";
import { FOLLOWUP_STEP_TEMPLATES } from "@/lib/emailTemplates";
import { cn } from "@/lib/utils";

interface BulkEmailBatchState {
  batchId: string;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  currentCompany: string | null;
  errors: Array<{ companyName: string; email: string; error: string }>;
}

interface BulkEmailModalProps {
  isOpen: boolean;
  selectedLeads: CompanyLeadDTO[];
  onClose: () => void;
  onCompleted: () => Promise<void>;
}

export function BulkEmailModal({
  isOpen,
  selectedLeads,
  onClose,
  onCompleted,
}: BulkEmailModalProps) {
  const [stepNumber, setStepNumber] = useState<1 | 2 | 3>(1);
  const [subjectTemplate, setSubjectTemplate] = useState(
    FOLLOWUP_STEP_TEMPLATES[0].subjectTemplate
  );
  const [bodyTemplate, setBodyTemplate] = useState(
    FOLLOWUP_STEP_TEMPLATES[0].bodyTemplate
  );
  const [submitting, setSubmitting] = useState(false);
  const [batch, setBatch] = useState<BulkEmailBatchState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setBatch(null);
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [isOpen]);

  const recipientStats = useMemo(() => {
    let withEmail = 0;
    let gmailCount = 0;
    let withoutEmail = 0;

    for (const lead of selectedLeads) {
      const gmail = lead.decisionMakers.find((d) =>
        d.email?.toLowerCase().endsWith("@gmail.com")
      );
      const any = lead.decisionMakers.find((d) => Boolean(d.email?.trim()));
      if (gmail || any) {
        withEmail += 1;
        if (gmail) gmailCount += 1;
      } else {
        withoutEmail += 1;
      }
    }
    return { withEmail, gmailCount, withoutEmail };
  }, [selectedLeads]);

  useEffect(() => {
    if (!isOpen || !batch || batch.status !== "RUNNING") return;

    const timer = setInterval(async () => {
      try {
        const res = await fetch(
          `/api/outreach/bulk-send?batchId=${encodeURIComponent(batch.batchId)}`,
          { cache: "no-store" }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (data.batch) {
          const next = data.batch as BulkEmailBatchState;
          setBatch(next);
          if (next.status !== "RUNNING") {
            void onCompleted();
          }
        }
      } catch {
        // retry next tick
      }
    }, 700);

    return () => clearInterval(timer);
  }, [isOpen, batch, onCompleted]);

  if (!isOpen) return null;

  const handleSelectStepTemplate = (step: 1 | 2 | 3) => {
    setStepNumber(step);
    const tpl = FOLLOWUP_STEP_TEMPLATES.find((t) => t.stepNumber === step);
    if (tpl) {
      setSubjectTemplate(tpl.subjectTemplate);
      setBodyTemplate(tpl.bodyTemplate);
    }
  };

  const handleStartBulkSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/outreach/bulk-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          leadIds: selectedLeads.map((l) => l.id),
          subjectTemplate,
          bodyTemplate,
          stepNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data.error || "Failed to start bulk email batch.");
        return;
      }
      if (data.batch) {
        setBatch(data.batch as BulkEmailBatchState);
        if (data.batch.status !== "RUNNING") {
          void onCompleted();
        }
      }
    } catch {
      setErrorMsg("Network error while initiating bulk email send.");
    } finally {
      setSubmitting(false);
    }
  };

  const processed = batch ? batch.sent + batch.failed : 0;
  const pct =
    batch && batch.total > 0 ? Math.round((processed / batch.total) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 border border-indigo-100">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Send Bulk Outreach Email ({selectedLeads.length} Selected)
              </h2>
              <p className="text-[11px] text-slate-500">
                {recipientStats.withEmail} with email ({recipientStats.gmailCount} @gmail.com)
                {recipientStats.withoutEmail > 0 &&
                  ` • ${recipientStats.withoutEmail} skipped (no email)`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            aria-label="Close bulk email modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleStartBulkSend} className="p-6 space-y-4">
          {errorMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {batch && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-2 text-slate-800">
                  {batch.status === "RUNNING" ? (
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  )}
                  {batch.status === "RUNNING"
                    ? `Sending ${batch.currentCompany || "..."}`
                    : "Bulk outreach batch completed"}
                </span>
                <span className="font-mono text-indigo-700">
                  Sent {batch.sent} / {batch.total}
                  {batch.failed > 0 ? ` (${batch.failed} failed)` : ""}
                </span>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
                <div
                  className={cn(
                    "h-full rounded-full transition-all duration-300",
                    batch.status === "FAILED"
                      ? "bg-rose-500"
                      : batch.status === "COMPLETED"
                      ? "bg-emerald-500"
                      : "bg-indigo-600"
                  )}
                  style={{ width: `${Math.max(5, pct)}%` }}
                />
              </div>

              {batch.errors.length > 0 && (
                <div className="max-h-24 overflow-y-auto rounded border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800 space-y-1">
                  {batch.errors.map((err, i) => (
                    <div key={i}>
                      • {err.companyName} ({err.email}): {err.error}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
              Follow-Up Step Template
            </label>
            <div className="grid grid-cols-3 gap-2">
              {FOLLOWUP_STEP_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.stepNumber}
                  type="button"
                  disabled={batch?.status === "RUNNING"}
                  onClick={() => handleSelectStepTemplate(tpl.stepNumber)}
                  className={cn(
                    "rounded-lg border px-3 py-2 text-left text-xs transition",
                    stepNumber === tpl.stepNumber
                      ? "border-indigo-500 bg-indigo-50 text-indigo-800 font-semibold"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  )}
                >
                  <div>{tpl.shortTitle}</div>
                  <div className="text-[10px] font-normal text-slate-500 truncate">
                    {tpl.subtitle}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">
              Subject Template
            </label>
            <input
              type="text"
              required
              disabled={batch?.status === "RUNNING"}
              value={subjectTemplate}
              onChange={(e) => setSubjectTemplate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-700">
                Email Body Template
              </label>
              <span className="text-[10px] font-mono text-slate-500">
                Variables: {"{{companyName}}"}, {"{{contactName}}"}, {"{{jobTitle}}"}
              </span>
            </div>
            <textarea
              rows={7}
              required
              disabled={batch?.status === "RUNNING"}
              value={bodyTemplate}
              onChange={(e) => setBodyTemplate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white p-3 text-xs text-slate-800 leading-relaxed focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {batch?.status === "COMPLETED" ? "Done" : "Cancel"}
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                batch?.status === "RUNNING" ||
                recipientStats.withEmail === 0
              }
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-60"
            >
              {submitting || batch?.status === "RUNNING" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Sending ({batch ? `${batch.sent}/${batch.total}` : "..."})
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  Send to {recipientStats.withEmail} Lead(s)
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
