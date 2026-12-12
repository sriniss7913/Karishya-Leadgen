import { normalizeIndianPhone } from "@/lib/normalize";

export interface ContactOutEnrichResult {
  email: string | null;
  phone: string | null;
  rawStatus: number;
}

function normalizeAnyPhone(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const indian = normalizeIndianPhone(raw);
  if (indian) return indian.formatted;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 8 && digits.length <= 15 && !/^(\d)\1{6,}$/.test(digits)) {
    return trimmed.startsWith("+") ? trimmed : `+${digits}`;
  }
  return null;
}

export async function enrichWithContactOut(params: {
  apiKey: string;
  linkedinUrl?: string | null;
  fullName?: string | null;
  companyName?: string | null;
  domain?: string | null;
}): Promise<ContactOutEnrichResult> {
  const payload: Record<string, unknown> = {
    include: ["work_email", "personal_email", "phone"],
  };

  if (params.linkedinUrl) {
    payload.linkedin_url = params.linkedinUrl;
  } else {
    if (params.fullName) payload.full_name = params.fullName;
    if (params.companyName) payload.company = [params.companyName];
    if (params.domain) payload.company_domain = [params.domain];
  }

  const res = await fetch("https://api.contactout.com/v1/people/enrich", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      token: params.apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20_000),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      (typeof data.message === "string" && data.message) ||
      (typeof data.error === "string" && data.error) ||
      `ContactOut API returned HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  const profile =
    data.profile && typeof data.profile === "object"
      ? (data.profile as Record<string, unknown>)
      : data;

  const candidateEmails: string[] = [];
  const pushEmail = (val: unknown) => {
    if (typeof val === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) {
      candidateEmails.push(val.trim().toLowerCase());
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item.trim())) {
          candidateEmails.push(item.trim().toLowerCase());
        }
      }
    }
  };

  pushEmail(profile.work_email);
  pushEmail(profile.personal_email);
  pushEmail(profile.email);
  pushEmail(profile.emails);

  const candidatePhones: string[] = [];
  const pushPhone = (val: unknown) => {
    if (typeof val === "string") {
      const normalized = normalizeAnyPhone(val);
      if (normalized) candidatePhones.push(normalized);
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string") {
          const normalized = normalizeAnyPhone(item);
          if (normalized) candidatePhones.push(normalized);
        }
      }
    }
  };

  pushPhone(profile.phone);
  pushPhone(profile.phones);

  return {
    email: candidateEmails[0] ?? null,
    phone: candidatePhones[0] ?? null,
    rawStatus: res.status,
  };
}
