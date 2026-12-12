import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordAppLog } from "@/lib/telemetry";
import { normalizeSignalHirePhone } from "@/services/signalHireService";

export const dynamic = "force-dynamic";

interface SignalHireContactItem {
  type?: string;
  subType?: string;
  value?: string;
}

interface SignalHireCallbackEntry {
  item?: string;
  status?: string;
  requestId?: string | number;
  candidate?: {
    fullName?: string;
    contacts?: SignalHireContactItem[];
    emails?: string[];
    phones?: string[];
  };
}

function normalizeLookupItem(raw?: string | null): string {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .trim()
    .split("?")[0]
    .split("#")[0]
    .replace(/\/+$/, "")
    .replace(/^https?:\/\/(?:www\.|in\.)?/i, "")
    .toLowerCase();
}

function extractSignalHireContacts(entry: SignalHireCallbackEntry): {
  email: string | null;
  phone: string | null;
} {
  const candidate = entry.candidate;
  if (!candidate) return { email: null, phone: null };

  const personalEmails: string[] = [];
  const workAndOtherEmails: string[] = [];
  const phones: string[] = [];

  if (Array.isArray(candidate.contacts)) {
    for (const c of candidate.contacts) {
      const val = typeof c.value === "string" ? c.value.trim() : "";
      if (!val) continue;
      const type = String(c.type ?? "").toLowerCase();
      const subType = String(c.subType ?? "").toLowerCase();

      if (type.includes("email") || val.includes("@")) {
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
          const lower = val.toLowerCase();
          if (subType.includes("personal") || type.includes("personal")) {
            personalEmails.push(lower);
          } else {
            workAndOtherEmails.push(lower);
          }
        }
      } else if (type.includes("phone") || type.includes("mobile")) {
        const normalized = normalizeSignalHirePhone(val);
        if (normalized) phones.push(normalized);
      }
    }
  }

  if (Array.isArray(candidate.emails)) {
    for (const e of candidate.emails) {
      if (typeof e === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e.trim())) {
        workAndOtherEmails.push(e.trim().toLowerCase());
      }
    }
  }

  if (Array.isArray(candidate.phones)) {
    for (const p of candidate.phones) {
      if (typeof p === "string") {
        const normalized = normalizeSignalHirePhone(p);
        if (normalized) phones.push(normalized);
      }
    }
  }

  return {
    email: personalEmails[0] ?? workAndOtherEmails[0] ?? null,
    phone: phones[0] ?? null,
  };
}

export async function POST(req: NextRequest) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  console.log("[signalhire-webhook] Received callback:", JSON.stringify(payload));

  const headerRequestId =
    req.headers.get("request-id")?.trim() ||
    req.headers.get("Request-Id")?.trim() ||
    req.nextUrl.searchParams.get("requestId")?.trim() ||
    null;

  const entries: SignalHireCallbackEntry[] = Array.isArray(payload)
    ? (payload as SignalHireCallbackEntry[])
    : payload && typeof payload === "object"
    ? [payload as SignalHireCallbackEntry]
    : [];

  let updatedLeads = 0;

  for (const entry of entries) {
    const reqId = entry.requestId ? String(entry.requestId) : headerRequestId;
    const rawItem = typeof entry.item === "string" ? entry.item.trim() : "";
    const normItem = normalizeLookupItem(rawItem);
    const itemSlug =
      normItem.includes("linkedin.com/in/") || normItem.includes("linkedin.com/company/")
        ? normItem.split("/").pop() || ""
        : "";

    let lead = reqId
      ? await prisma.companyLead.findFirst({
          where: { signalHireRequestId: reqId, deletedAt: null },
          include: { decisionMakers: { orderBy: { createdAt: "asc" } } },
        })
      : null;

    if (!lead && (normItem || rawItem)) {
      const searchNeedle = itemSlug || normItem || rawItem;
      lead = await prisma.companyLead.findFirst({
        where: {
          deletedAt: null,
          OR: [
            {
              decisionMakers: {
                some: {
                  OR: [
                    {
                      linkedinProfileUrl: {
                        contains: searchNeedle,
                        mode: "insensitive",
                      },
                    },
                    { email: { equals: rawItem, mode: "insensitive" } },
                    { phoneOrWhatsapp: rawItem },
                  ],
                },
              },
            },
            { linkedinUrl: { contains: searchNeedle, mode: "insensitive" } },
          ],
        },
        include: { decisionMakers: { orderBy: { createdAt: "asc" } } },
      });
    }

    if (!lead) {
      await recordAppLog({
        level: "WARN",
        source: "webhook",
        message: `SignalHire webhook unmatched (status=${entry.status ?? "unknown"}, requestId=${reqId ?? "none"}, item=${rawItem || "none"}).`,
        metadata: { status: entry.status, requestId: reqId, item: rawItem },
      });
      continue;
    }

    if (entry.status !== "success") {
      await prisma.companyLead.update({
        where: { id: lead.id },
        data: { signalHireRequestId: null },
      });
      await recordAppLog({
        level: "INFO",
        source: "webhook",
        message: `SignalHire webhook returned status=${entry.status ?? "failed"} for ${lead.companyName}; cleared pending state.`,
        metadata: {
          companyLeadId: lead.id,
          requestId: reqId,
          status: entry.status,
          item: rawItem,
        },
      });
      continue;
    }

    const { email, phone } = extractSignalHireContacts(entry);
    const targetDm =
      (normItem
        ? lead.decisionMakers.find((d) => {
            const dmLi = normalizeLookupItem(d.linkedinProfileUrl);
            const dmEmail = d.email?.toLowerCase().trim() ?? "";
            return (
              (Boolean(dmLi) &&
                (dmLi === normItem ||
                  (Boolean(itemSlug) && dmLi.includes(itemSlug)))) ||
              (Boolean(dmEmail) && dmEmail === rawItem.toLowerCase())
            );
          })
        : null) ??
      lead.decisionMakers[0] ??
      null;

    await prisma.$transaction(async (tx) => {
      if (targetDm && (email || phone)) {
        await tx.decisionMaker.update({
          where: { id: targetDm.id },
          data: {
            ...(email ? { secondaryEmail: email } : {}),
            ...(phone ? { secondaryPhone: phone } : {}),
            verificationSource: "SIGNALHIRE",
          },
        });
      }

      await tx.companyLead.update({
        where: { id: lead.id },
        data: {
          ...(email
            ? {
                secondaryEmail: email,
                secondaryEmailSource: "SIGNALHIRE",
              }
            : {}),
          ...(phone
            ? {
                secondaryPhone: phone,
                secondaryPhoneSource: "SIGNALHIRE",
              }
            : {}),
          signalHireRequestId: null,
        },
      });
    });

    updatedLeads += 1;
    await recordAppLog({
      level: "INFO",
      source: "webhook",
      message: `SignalHire webhook updated ${lead.companyName}: email=${
        email || "none"
      }, phone=${phone || "none"}`,
      metadata: {
        companyLeadId: lead.id,
        requestId: reqId,
        email,
        phone,
      },
    });
  }

  return NextResponse.json({ ok: true, updatedLeads });
}
