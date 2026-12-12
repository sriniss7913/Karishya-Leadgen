import { normalizeIndianPhone } from "@/lib/normalize";

export function normalizeSignalHirePhone(raw?: string | null): string | null {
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

export async function requestSignalHireLookup(params: {
  apiKey: string;
  item: string;
  callbackUrl: string;
}): Promise<{ requestId: string }> {
  const res = await fetch("https://www.signalhire.com/api/v1/candidate/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: params.apiKey,
    },
    body: JSON.stringify({
      items: [params.item],
      callbackUrl: params.callbackUrl,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      (typeof data.message === "string" && data.message) ||
      (typeof data.error === "string" && data.error) ||
      `SignalHire API returned HTTP ${res.status}`;
    throw new Error(errMsg);
  }

  const rawId =
    data.requestId ??
    (data.data && typeof data.data === "object"
      ? (data.data as Record<string, unknown>).requestId
      : null);

  if (!rawId) {
    throw new Error("SignalHire API did not return a requestId.");
  }

  return { requestId: String(rawId) };
}
