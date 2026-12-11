"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  Save,
  Send,
  Shield,
} from "lucide-react";
import { cn, formatRelativeDate } from "@/lib/utils";

interface EmailSenderConfigState {
  senderName: string;
  senderEmail: string;
  replyToEmail: string;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
  hasSmtpPass: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

const DEFAULT_EMAIL_STATE: EmailSenderConfigState = {
  senderName: "Karishya Recruitment",
  senderEmail: "",
  replyToEmail: "",
  smtpHost: "",
  smtpPort: 587,
  smtpUser: "",
  smtpPass: "",
  smtpSecure: false,
  hasSmtpPass: false,
  updatedBy: null,
  updatedAt: null,
};

export function AdminEmailSenderPanel() {
  const [config, setConfig] = useState<EmailSenderConfigState>(DEFAULT_EMAIL_STATE);
  const [testRecipient, setTestRecipient] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/email-settings");
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Failed to load outreach email settings.",
        });
        return;
      }
      if (data.config) {
        setConfig({
          ...DEFAULT_EMAIL_STATE,
          ...data.config,
          replyToEmail: data.config.replyToEmail ?? "",
        });
      }
    } catch {
      setNotice({
        type: "error",
        text: "Network error while loading outreach email settings.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/email-settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          senderName: config.senderName,
          senderEmail: config.senderEmail,
          replyToEmail: config.replyToEmail || null,
          smtpHost: config.smtpHost,
          smtpPort: Number(config.smtpPort) || 587,
          smtpUser: config.smtpUser,
          smtpPass: config.smtpPass,
          smtpSecure: config.smtpSecure,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Failed to save email sender settings.",
        });
        return;
      }
      if (data.config) {
        setConfig({
          ...DEFAULT_EMAIL_STATE,
          ...data.config,
          replyToEmail: data.config.replyToEmail ?? "",
        });
      }
      setNotice({
        type: "success",
        text: `Outreach sender email (${data.config?.senderEmail || config.senderEmail}) saved cleanly.`,
      });
    } catch {
      setNotice({
        type: "error",
        text: "Network error while saving email sender settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestSend = async () => {
    setTesting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/email-settings/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toEmail: testRecipient.trim() || undefined,
          senderName: config.senderName,
          senderEmail: config.senderEmail,
          replyToEmail: config.replyToEmail || null,
          smtpHost: config.smtpHost,
          smtpPort: Number(config.smtpPort) || 587,
          smtpUser: config.smtpUser,
          smtpPass: config.smtpPass,
          smtpSecure: config.smtpSecure,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setNotice({
          type: "error",
          text: data.error || "Test email failed. Verify SMTP credentials.",
        });
        return;
      }
      setNotice({
        type: "success",
        text: `Test email sent cleanly to ${data.toEmail} from ${data.fromAddress}!`,
      });
    } catch {
      setNotice({
        type: "error",
        text: "Network error while sending test email.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-indigo-100 bg-indigo-50 text-indigo-600">
            <Mail className="h-5 w-5" />
          </div>
          <div>
            <h2
              id="email-sender-heading"
              className="text-sm font-bold text-slate-900"
            >
              Outreach Sender Email Settings (Admin Only)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Configure the active &ldquo;From&rdquo; email &amp; SMTP credentials directly here for bulk outreach and 3-step follow-up emails (no Coolify restart required).
            </p>
          </div>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
          <Shield className="h-3.5 w-3.5" />
          {config.senderEmail || "Not configured"}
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
          Loading outreach email sender configuration...
        </div>
      ) : (
        <form
          onSubmit={handleSave}
          aria-labelledby="email-sender-heading"
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Sender Name
              </label>
              <input
                type="text"
                value={config.senderName}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, senderName: e.target.value }))
                }
                placeholder="Srinivasan | Synvora Technologies"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Source Sender Email (From)
              </label>
              <input
                type="email"
                value={config.senderEmail}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, senderEmail: e.target.value }))
                }
                placeholder="outreach@synvorahr.com"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                Reply-To Email (Optional)
              </label>
              <input
                type="email"
                value={config.replyToEmail}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, replyToEmail: e.target.value }))
                }
                placeholder="hr@synvorahr.com"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="space-y-1 sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">
                SMTP Host
              </label>
              <input
                type="text"
                value={config.smtpHost}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, smtpHost: e.target.value }))
                }
                placeholder="smtp.gmail.com"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                SMTP Port
              </label>
              <input
                type="number"
                min={1}
                max={65535}
                value={config.smtpPort}
                onChange={(e) => {
                  const port = Number.parseInt(e.target.value, 10) || 587;
                  setConfig((p) => ({
                    ...p,
                    smtpPort: port,
                    smtpSecure: port === 465 ? true : p.smtpSecure,
                  }));
                }}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={config.smtpSecure}
                  onChange={(e) =>
                    setConfig((p) => ({ ...p, smtpSecure: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                Use SSL/TLS (Port 465)
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                SMTP Username
              </label>
              <input
                type="text"
                value={config.smtpUser}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, smtpUser: e.target.value }))
                }
                placeholder="outreach@synvorahr.com"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-slate-700">
                SMTP App Password
              </label>
              <input
                type="password"
                value={config.smtpPass}
                onChange={(e) =>
                  setConfig((p) => ({ ...p, smtpPass: e.target.value }))
                }
                placeholder={
                  config.hasSmtpPass
                    ? "Stored in DB (leave masked to keep)"
                    : "Enter SMTP / Gmail App Password"
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                value={testRecipient}
                onChange={(e) => setTestRecipient(e.target.value)}
                placeholder="Test recipient (defaults to your admin email)"
                className="w-64 rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none"
              />
              <button
                type="button"
                disabled={testing || saving}
                onClick={() => void handleTestSend()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                ) : (
                  <Send className="h-3.5 w-3.5 text-indigo-600" />
                )}
                {testing ? "Sending Test..." : "Send Test Email"}
              </button>
            </div>

            <div className="flex items-center gap-3">
              {config.updatedBy && (
                <span className="text-[11px] text-slate-500">
                  Updated by{" "}
                  <span className="font-mono font-medium text-slate-700">
                    {config.updatedBy}
                  </span>{" "}
                  ({formatRelativeDate(config.updatedAt)})
                </span>
              )}
              <button
                type="submit"
                disabled={saving || testing}
                className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                {saving ? "Saving..." : "Save Email Settings"}
              </button>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
