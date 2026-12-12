import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordAppLog } from "@/lib/telemetry";
import { normalizeSignalHirePhone } from "@/services/signalHireService";

export const dynamic = "force-dynamic";

interface SignalHireContactItem {
  type?: string;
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

function extractSignalHireContacts(entry: SignalHireCallbackEntry): {
  email: string | null;
  phone: string | null;
} {
  const candidate = entry.candidate;
  if (!candidate) return { email: null, phone: null };

  const emails: string[] = [];
  const phones: string[] = [];

  if (Array.isArray(candidate.contacts)) {
    for (const c of candidate.contacts) {
      const val = typeof c.value === "string" ? c.value.trim() : "";
      if (!val) continue;
      const type = String(c.type ?? "").toLowerCase();
      if (type.includes("email") || val.includes("@")) {
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
          emails.push(val.toLowerCase());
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
        emails.push(e.trim().toLowerCase());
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
    email: emails[0] ?? null,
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

  const headerRequestId =
    req.headers.get("request-id")?.trim() ||
    req.nextUrl.searchParams.get("requestId")?.trim() ||
    null;

  const entries: SignalHireCallbackEntry[] = Array.isArray(payload)
    ? (payload as SignalHireCallbackEntry[])
    : payload && typeof payload === "object"
    ? [payload as SignalHireCallbackEntry]
    : [];

  let updatedLeads = 0;

  for (const entry of entries) {
    if (entry.status !== "success") continue;

    const reqId = entry.requestId ? String(entry.requestId) : headerRequestId;
    const item = typeof entry.item === "string" ? entry.item.trim() : "";
    const { email, phone } = extractSignalHireContacts(entry);

    let lead = reqId
      ? await prisma.companyLead.findFirst({
          where: { signalHireRequestId: reqId, deletedAt: null },
          include: { decisionMakers: { orderBy: { createdAt: "asc" } } },
        })
      : null;

    if (!lead && item) {
      lead = await prisma.companyLead.findFirst({
        where: {
          deletedAt: null,
          OR: [
            {
              decisionMakers: {
                some: {
                  OR: [
                    { linkedinProfileUrl: { contains: item, mode: "insensitive" } },
                    { email: { equals: item, mode: "insensitive" } },
                    { phoneOrWhatsapp: item },
                  ],
                },
              },
            },
            { linkedinUrl: { contains: item, mode: "insensitive" } },
          ],
        },
        include: { decisionMakers: { orderBy: { createdAt: "asc" } } },
      });
    }

    if (!lead) continue;

    const targetDm =
      (item
        ? lead.decisionMakers.find(
            (d) =>
              d.linkedinProfileUrl?.toLowerCase().includes(item.toLowerCase()) ||
              d.email?.toLowerCase() === item.toLowerCase()
          )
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
