"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Loader2,
  Shield,
  Sparkles,
} from "lucide-react";
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_FLASH_MODELS,
  cn,
  formatRelativeDate,
  type GeminiFlashModelId,
} from "@/lib/utils";

const MODEL_DESCRIPTIONS: Record<GeminiFlashModelId, string> = {
  "gemini-3.5-flash":
    "Balanced speed, consultancy classification accuracy, and tailored B2B pitch quality.",
  "gemini-3.5-flash-lite":
    "Ultra-low token cost and lowest latency for high-volume 3.5 qualification runs.",
  "gemini-3.8-flash":
    "Latest-generation reasoning for nuanced company filtering and domain inference.",
  "gemini-3.8-flash-lite":
    "Fastest 3.8 lightweight model for economical batch qualification.",
};

export function AdminAiEnginePanel() {
  const [selectedModel, setSelectedModel] =
    useState<GeminiFlashModelId>(DEFAULT_GEMINI_MODEL);
  const [savedModel, setSavedModel] =
    useState<GeminiFlashModelId>(DEFAULT_GEMINI_MODEL);
  const [updatedBy, setUpdatedBy] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings");
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Failed to load AI engine settings.",
        });
        return;
      }
      const activeModel = data.active_ai_model ?? data.geminiModel;
      setSelectedModel(activeModel);
      setSavedModel(activeModel);
      setUpdatedBy(data.updatedBy ?? null);
      setUpdatedAt(data.updatedAt ?? null);
    } catch {
      setNotice({
        type: "error",
        text: "Network error while loading AI engine settings.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          active_ai_model: selectedModel,
          geminiModel: selectedModel,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Failed to save AI model configuration.",
        });
        return;
      }
      const nextSaved = data.active_ai_model ?? data.geminiModel;
      setSavedModel(nextSaved);
      setUpdatedBy(data.updatedBy ?? null);
      setUpdatedAt(data.updatedAt ?? null);
      setNotice({
        type: "success",
        text: `Active AI engine (SystemSetting: active_ai_model) updated to ${nextSaved}.`,
      });
    } catch {
      setNotice({
        type: "error",
        text: "Network error while saving AI engine settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-indigo-100 bg-indigo-50 text-indigo-600">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h2
              id="ai-engine-heading"
              className="text-sm font-bold text-slate-900"
            >
              AI Engine Configuration (Admin Only)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Controls which Google Gemini model runs consultancy filtering,
              domain inference, and pitch generation across the entire workspace.
              Standard user accounts cannot view or change this setting.
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          <Shield className="h-3.5 w-3.5" />
          Active: <span className="font-mono">{savedModel}</span>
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
        <div className="py-10 text-center text-xs text-slate-500">
          <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin text-indigo-600" />
          Loading workspace AI engine settings...
        </div>
      ) : (
        <form
          onSubmit={handleSave}
          aria-labelledby="ai-engine-heading"
          className="space-y-5"
        >
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Quick Presets:
            </span>
            <button
              type="button"
              onClick={() => setSelectedModel("gemini-3.5-flash-lite")}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-semibold transition",
                selectedModel === "gemini-3.5-flash-lite"
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              )}
            >
              Fast / Lightweight (3.5 Flash-Lite)
            </button>
            <button
              type="button"
              onClick={() => setSelectedModel("gemini-3.8-flash-lite")}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-semibold transition",
                selectedModel === "gemini-3.8-flash-lite"
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              )}
            >
              Latest Fast (3.8 Flash-Lite)
            </button>
            <button
              type="button"
              onClick={() => setSelectedModel("gemini-3.5-flash")}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-semibold transition",
                selectedModel === "gemini-3.5-flash"
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              )}
            >
              Standard Flash (3.5)
            </button>
            <button
              type="button"
              onClick={() => setSelectedModel("gemini-3.8-flash")}
              className={cn(
                "rounded-md border px-2.5 py-1 text-xs font-semibold transition",
                selectedModel === "gemini-3.8-flash"
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
              )}
            >
              Standard Flash (3.8)
            </button>
          </div>

          <fieldset className="space-y-3">
            <legend className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Select Gemini Model (3.5 &amp; 3.8 Flash / Flash-Lite)
            </legend>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {GEMINI_FLASH_MODELS.map((m) => {
                const checked = selectedModel === m.id;
                const isActiveSaved = savedModel === m.id;
                return (
                  <label
                    key={m.id}
                    htmlFor={`model-${m.id}`}
                    className={cn(
                      "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition",
                      checked
                        ? "border-indigo-500 bg-indigo-50/50 ring-2 ring-indigo-500/15"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60"
                    )}
                  >
                    <input
                      id={`model-${m.id}`}
                      type="radio"
                      name="geminiModel"
                      value={m.id}
                      checked={checked}
                      onChange={() => setSelectedModel(m.id)}
                      className="mt-0.5 h-4 w-4 accent-indigo-600"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {m.label}
                        </span>
                        {isActiveSaved && (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Saved
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-indigo-700">
                        {m.id}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        {MODEL_DESCRIPTIONS[m.id]}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div className="text-xs text-slate-500">
              {updatedBy ? (
                <>
                  Last updated by{" "}
                  <span className="font-mono font-medium text-slate-700">
                    {updatedBy}
                  </span>{" "}
                  ({formatRelativeDate(updatedAt)})
                </>
              ) : (
                "Using default workspace setting (gemini-3.5-flash)."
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
                  <Sparkles className="h-3.5 w-3.5" />
                  Save AI Engine Model
                </>
              )}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
