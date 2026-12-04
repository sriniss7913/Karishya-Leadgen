import React from "react";
import type { LeadStatus } from "@/types/leads";
import { cn } from "@/lib/utils";

const STATUS_CONFIG: Record<
  LeadStatus,
  { label: string; className: string }
> = {
  NEW: {
    label: "New",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  CONTACTED: {
    label: "Contacted",
    className: "bg-amber-50 text-amber-700 border-amber-200",
  },
  QUALIFIED: {
    label: "Qualified",
    className: "bg-sky-50 text-sky-700 border-sky-200",
  },
  CONVERTED_TO_CLIENT: {
    label: "Client",
    className: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  REJECTED: {
    label: "Rejected",
    className: "bg-slate-100 text-slate-600 border-slate-200",
  },
};

export function LeadStatusBadge({ status }: { status: LeadStatus }) {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG.NEW;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        cfg.className
      )}
    >
      {cfg.label}
    </span>
  );
}

export function LeadScoreBadge({ score }: { score: number }) {
  const color =
    score >= 85
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : score >= 60
      ? "bg-amber-50 text-amber-700 border-amber-200"
      : "bg-slate-100 text-slate-700 border-slate-200";

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-xs font-semibold tabular-nums",
        color
      )}
      title={`Lead Priority Score: ${score}/100`}
    >
      {score}
      <span className="text-[10px] font-normal opacity-75">/100</span>
    </span>
  );
}
