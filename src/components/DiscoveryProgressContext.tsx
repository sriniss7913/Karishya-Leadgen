"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { Loader2, Radar } from "lucide-react";
import type { SearchRunDTO, SearchRunStatus } from "@/types/leads";
import { isAdminRole, resolveGenericStage } from "@/lib/runSanitizer";

export const ACTIVE_RUN_STORAGE_KEY = "karishya_active_search_run_id";

export interface DiscoveryActivityEntry {
  id: string;
  time: string;
  text: string;
}

const ACTIVE_STATUSES = new Set<SearchRunStatus>([
  "QUEUED",
  "SCRAPING_PORTALS",
  "AI_FILTERING",
  "ENRICHING_CONTACTS",
]);

interface DiscoveryProgressContextValue {
  activeRun: SearchRunDTO | null;
  isRunning: boolean;
  isCancelling: boolean;
  elapsedSec: number;
  errorMsg: string | null;
  activityLog: DiscoveryActivityEntry[];
  startTrackingRun: (run: SearchRunDTO) => void;
  cancelActiveRun: (runId: string) => Promise<void>;
  setErrorMsg: (msg: string | null) => void;
  appendActivity: (text: string) => void;
  resetActivity: (initialText?: string) => void;
}

const DiscoveryProgressContext =
  createContext<DiscoveryProgressContextValue | null>(null);

export function useDiscoveryProgress() {
  const ctx = useContext(DiscoveryProgressContext);
  if (!ctx) {
    throw new Error(
      "useDiscoveryProgress must be used inside DiscoveryProgressProvider"
    );
  }
  return ctx;
}

function syncRunIdToStorageAndUrl(runId: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (runId) {
      window.localStorage.setItem(ACTIVE_RUN_STORAGE_KEY, runId);
      const url = new URL(window.location.href);
      if (url.searchParams.get("runId") !== runId) {
        url.searchParams.set("runId", runId);
        window.history.replaceState({}, "", url.toString());
      }
    } else {
      window.localStorage.removeItem(ACTIVE_RUN_STORAGE_KEY);
      const url = new URL(window.location.href);
      if (url.searchParams.has("runId")) {
        url.searchParams.delete("runId");
        window.history.replaceState({}, "", url.toString());
      }
    }
  } catch {
    // Ignore storage/history restrictions
  }
}

export function DiscoveryProgressProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [isAdminUser, setIsAdminUser] = useState(false);
  const [activeRun, setActiveRun] = useState<SearchRunDTO | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activityLog, setActivityLog] = useState<DiscoveryActivityEntry[]>([]);

  useEffect(() => {
    if (pathname === "/login" || pathname === "/register") return;
    let cancelled = false;
    void fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.user) {
          setIsAdminUser(isAdminRole(data.user.role));
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastStatusTextRef = useRef<string>("");
  const currentPollingIdRef = useRef<string | null>(null);

  const appendActivity = useCallback((text: string) => {
    const time = new Date().toLocaleTimeString("en-IN", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    setActivityLog((prev) => [
      ...prev.slice(-24),
      { id: `${Date.now()}-${Math.random()}`, time, text },
    ]);
  }, []);

  const resetActivity = useCallback(
    (initialText?: string) => {
      setElapsedSec(0);
      lastStatusTextRef.current = "";
      if (initialText) {
        const time = new Date().toLocaleTimeString("en-IN", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
        setActivityLog([
          { id: `${Date.now()}-${Math.random()}`, time, text: initialText },
        ]);
      } else {
        setActivityLog([]);
      }
    },
    []
  );

  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => setElapsedSec((p) => p + 1), 1000);
    return () => clearInterval(interval);
  }, [isRunning]);

  const pollRun = useCallback(
    async (runId: string) => {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      currentPollingIdRef.current = runId;

      try {
        const res = await fetch(`/api/discovery/runs/${runId}`);
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          if (currentPollingIdRef.current === runId) {
            setIsRunning(false);
            setIsCancelling(false);
            syncRunIdToStorageAndUrl(null);
          }
          return;
        }
        const data = await res.json();
        if (!res.ok || !data.searchRun) {
          throw new Error(data.error || "Failed to poll search run status.");
        }

        const run = data.searchRun as SearchRunDTO;
        setActiveRun(run);

        if (run.statusMessage && run.statusMessage !== lastStatusTextRef.current) {
          lastStatusTextRef.current = run.statusMessage;
          appendActivity(run.statusMessage);
        }

        if (run.status === "COMPLETED") {
          setIsRunning(false);
          setIsCancelling(false);
          currentPollingIdRef.current = null;
          syncRunIdToStorageAndUrl(null);
          window.dispatchEvent(
            new CustomEvent("karishya:discovery-completed", {
              detail: { searchRun: run },
            })
          );
          return;
        }

        if (run.status === "CANCELLED") {
          setIsRunning(false);
          setIsCancelling(false);
          currentPollingIdRef.current = null;
          syncRunIdToStorageAndUrl(null);
          if ((run.companiesUpserted ?? 0) > 0) {
            window.dispatchEvent(
              new CustomEvent("karishya:discovery-completed", {
                detail: { searchRun: run },
              })
            );
          }
          return;
        }

        if (run.status === "FAILED") {
          setIsRunning(false);
          setIsCancelling(false);
          currentPollingIdRef.current = null;
          setErrorMsg(run.errorMessage || "Discovery pipeline failed.");
          syncRunIdToStorageAndUrl(null);
          return;
        }

        setIsRunning(true);
        pollTimerRef.current = setTimeout(() => {
          void pollRun(runId);
        }, 1800);
      } catch (err) {
        setIsRunning(false);
        setIsCancelling(false);
        currentPollingIdRef.current = null;
        setErrorMsg(
          err instanceof Error ? err.message : "Error polling discovery status."
        );
      }
    },
    [appendActivity]
  );

  const startTrackingRun = useCallback(
    (run: SearchRunDTO) => {
      setErrorMsg(null);
      setIsCancelling(false);
      setActiveRun(run);
      if (ACTIVE_STATUSES.has(run.status)) {
        setIsRunning(true);
        syncRunIdToStorageAndUrl(run.id);
        void pollRun(run.id);
      } else {
        setIsRunning(false);
        syncRunIdToStorageAndUrl(null);
      }
    },
    [pollRun]
  );

  const cancelActiveRun = useCallback(
    async (runId: string) => {
      if (!runId || isCancelling) return;
      setIsCancelling(true);
      try {
        const res = await fetch(`/api/discovery/runs/${runId}/cancel`, {
          method: "POST",
        });
        const data = await res.json();
        if (!res.ok) {
          setIsCancelling(false);
          setErrorMsg(data.error || "Failed to cancel search run.");
          return;
        }
        if (data.searchRun) {
          const cancelledRun = data.searchRun as SearchRunDTO;
          setActiveRun(cancelledRun);
          setIsRunning(false);
          setIsCancelling(false);
          if (pollTimerRef.current) {
            clearTimeout(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          currentPollingIdRef.current = null;
          syncRunIdToStorageAndUrl(null);
          appendActivity("[PIPELINE] Run cancelled by user");
          if ((cancelledRun.companiesUpserted ?? 0) > 0) {
            window.dispatchEvent(
              new CustomEvent("karishya:discovery-completed", {
                detail: { searchRun: cancelledRun },
              })
            );
          }
        }
      } catch (err) {
        setIsCancelling(false);
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to cancel search run."
        );
      }
    },
    [isCancelling, appendActivity]
  );

  // Restore active search run across page reloads & route switches
  useEffect(() => {
    if (pathname === "/login" || pathname === "/register") return;

    let cancelled = false;
    (async () => {
      try {
        const url = new URL(window.location.href);
        const urlRunId = url.searchParams.get("runId");
        const storedRunId = window.localStorage.getItem(ACTIVE_RUN_STORAGE_KEY);
        const candidateId = urlRunId || storedRunId;

        if (candidateId) {
          const res = await fetch(`/api/discovery/runs/${candidateId}`);
          if (res.ok) {
            const data = await res.json();
            const run = data.searchRun as SearchRunDTO | undefined;
            if (!cancelled && run && ACTIVE_STATUSES.has(run.status)) {
              setActiveRun(run);
              setIsRunning(true);
              if (currentPollingIdRef.current !== run.id) {
                void pollRun(run.id);
              }
              return;
            }
          }
        }

        const activeRes = await fetch("/api/search-runs/active");
        if (!activeRes.ok) return;
        const activeData = await activeRes.json();
        const active = activeData.searchRun as SearchRunDTO | null;
        if (!cancelled && active && ACTIVE_STATUSES.has(active.status)) {
          setActiveRun(active);
          setIsRunning(true);
          syncRunIdToStorageAndUrl(active.id);
          if (currentPollingIdRef.current !== active.id) {
            void pollRun(active.id);
          }
        } else if (!cancelled && !active && candidateId) {
          syncRunIdToStorageAndUrl(null);
        }
      } catch {
        // Ignore transient restore checks
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pathname, pollRun]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, []);

  const showFloatingBar =
    isRunning && activeRun && ACTIVE_STATUSES.has(activeRun.status);

  const floatingLabel = activeRun
    ? isAdminUser
      ? activeRun.statusMessage
      : resolveGenericStage(activeRun)
    : "";

  return (
    <DiscoveryProgressContext.Provider
      value={{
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
      }}
    >
      {showFloatingBar && activeRun && (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-indigo-200 bg-indigo-950 text-white px-4 py-2 text-xs shadow-sm"
        >
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-300" />
              <Radar className="h-3.5 w-3.5 shrink-0 text-emerald-300 hidden sm:block" />
              <span className="truncate font-medium">
                {isCancelling
                  ? "Cancelling search run..."
                  : `Discovery in progress: ${activeRun.progressPercent}% — ${floatingLabel}`}
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-indigo-200">
              <span>{activeRun.portals.join(", ")}</span>
              <div className="h-1.5 w-24 overflow-hidden rounded-full bg-indigo-900">
                <div
                  className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                  style={{ width: `${Math.max(6, activeRun.progressPercent)}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}
      {children}
    </DiscoveryProgressContext.Provider>
  );
}
