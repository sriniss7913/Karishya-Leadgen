import React from "react";
import { cn } from "@/lib/utils";

const PORTAL_STYLES: Record<string, string> = {
  LinkedIn: "bg-blue-50 text-blue-700 border-blue-200",
  Naukri: "bg-sky-50 text-sky-700 border-sky-200",
  Shine: "bg-violet-50 text-violet-700 border-violet-200",
  Indeed: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

export function PortalBadge({
  portal,
  size = "sm",
}: {
  portal: string;
  size?: "xs" | "sm";
}) {
  const style =
    PORTAL_STYLES[portal] ?? "bg-slate-100 text-slate-700 border-slate-200";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border font-medium",
        size === "xs" ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs",
        style
      )}
    >
      {portal}
    </span>
  );
}
