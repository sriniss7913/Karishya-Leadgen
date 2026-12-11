import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getEffectiveEmailSenderConfig } from "@/lib/emailSettings";
import { recordActivityLog } from "@/lib/telemetry";
import {
  renderOutreachTemplate,
  sendOutreachEmail,
} from "@/services/emailService";

export const dynamic = "force-dynamic";

export interface BulkOutreachBatchStatus {
  batchId: string;
  status: "RUNNING" | "COMPLETED" | "FAILED";
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  currentCompany: string | null;
  errors: Array<{ companyName: string; email: string; error: string }>;
  startedAt: string;
  completedAt: string | null;
}

const globalForBulk = globalThis as unknown as {
  karishyaBulkOutreachBatches?: Map<string, BulkOutreachBatchStatus>;
};

function getBatchStore(): Map<string, BulkOutreachBatchStatus> {
  if (!globalForBulk.karishyaBulkOutreachBatches) {
    globalForBulk.karishyaBulkOutreachBatches = new Map();
  }
  return globalForBulk.karishyaBulkOutreachBatches;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const batchId = req.nextUrl.searchParams.get("batchId")?.trim();
  if (!batchId) {
    return NextResponse.json(
      { error: "batchId query parameter is required." },
      { status: 400 }
    );
  }

  const state = getBatchStore().get(batchId);
  if (!state) {
    return NextResponse.json(
      { error: "Bulk send batch not found or expired." },
      { status: 404 }
    );
  }

  return NextResponse.json({ batch: state });
}

export async function POST(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: {
    leadIds?: string[];
    subjectTemplate?: string;
    bodyTemplate?: string;
    stepNumber?: number;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const leadIds = Array.isArray(body.leadIds)
    ? Array.from(new Set(body.leadIds.map((id) => String(id).trim()).filter(Boolean)))
    : [];
  const subjectTemplate = body.subjectTemplate?.trim();
  const bodyTemplate = body.bodyTemplate?.trim();
  const stepNumber =
    body.stepNumber === 2 ? 2 : body.stepNumber === 3 ? 3 : 1;

  if (leadIds.length === 0) {
    return NextResponse.json(
      { error: "Select at least one lead for bulk email." },
      { status: 400 }
    );
  }
  if (!subjectTemplate || !bodyTemplate) {
    return NextResponse.json(
      { error: "Subject and email body template are required." },
      { status: 400 }
    );
  }

  const senderCfg = await getEffectiveEmailSenderConfig();
  if (
    !senderCfg.senderEmail ||
    !senderCfg.smtpHost ||
    !senderCfg.smtpUser ||
    !senderCfg.smtpPass
  ) {
    return NextResponse.json(
      {
        error:
          "Outreach Sender Email / SMTP credentials are not configured yet. Ask an Admin to configure them in the Admin Panel.",
      },
      { status: 400 }
    );
  }

  const leads = await prisma.companyLead.findMany({
    where: { id: { in: leadIds }, deletedAt: null },
    include: {
      decisionMakers: { orderBy: { createdAt: "asc" } },
      jobSignals: { orderBy: [{ postedAt: "desc" }, { discoveredAt: "desc" }] },
    },
  });

  if (leads.length === 0) {
    return NextResponse.json(
      { error: "No matching leads found." },
      { status: 404 }
    );
  }

  const sendQueue: Array<{
    leadId: string;
    companyName: string;
    currentStatus: LeadStatus;
    recipientEmail: string;
    contactName: string | null;
    jobTitle: string | null;
    industryDomain: string;
    location: string | null;
  }> = [];

  let skippedNoEmail = 0;

  for (const lead of leads) {
    const gmailDm = lead.decisionMakers.find((d) =>
      d.email?.toLowerCase().endsWith("@gmail.com")
    );
    const anyEmailDm = lead.decisionMakers.find((d) => Boolean(d.email?.trim()));
    const targetDm = gmailDm ?? anyEmailDm ?? null;
    const recipientEmail = targetDm?.email?.trim() ?? "";

    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      skippedNoEmail += 1;
      continue;
    }

    sendQueue.push({
      leadId: lead.id,
      companyName: lead.companyName,
      currentStatus: lead.status,
      recipientEmail: recipientEmail.toLowerCase(),
      contactName: targetDm?.fullName ?? null,
      jobTitle: lead.jobSignals[0]?.jobTitle ?? null,
      industryDomain: lead.industryDomain,
      location: lead.jobSignals[0]?.location ?? "India",
    });
  }

  const batchId = randomUUID();
  const store = getBatchStore();
  // Prune old batches if store grows past 50 entries
  if (store.size > 50) {
    const firstKey = store.keys().next().value;
    if (firstKey) store.delete(firstKey);
  }

  const batchState: BulkOutreachBatchStatus = {
    batchId,
    status: sendQueue.length === 0 ? "COMPLETED" : "RUNNING",
    total: sendQueue.length,
    sent: 0,
    failed: 0,
    skipped: skippedNoEmail,
    currentCompany: sendQueue[0]?.companyName ?? null,
    errors: [],
    startedAt: new Date().toISOString(),
    completedAt: sendQueue.length === 0 ? new Date().toISOString() : null,
  };
  store.set(batchId, batchState);

  if (sendQueue.length > 0) {
    setImmediate(() => {
      void (async () => {
        try {
          for (let i = 0; i < sendQueue.length; i++) {
            const item = sendQueue[i];
            batchState.currentCompany = item.companyName;

            const subject = renderOutreachTemplate(subjectTemplate, item);
            const renderedBody = renderOutreachTemplate(bodyTemplate, item);

            let sendStatus: "SENT" | "FAILED" = "SENT";
            let sendErr: string | null = null;
            try {
              await sendOutreachEmail({
                to: item.recipientEmail,
                subject,
                body: renderedBody,
              });
              batchState.sent += 1;
            } catch (err) {
              sendStatus = "FAILED";
              sendErr =
                err instanceof Error ? err.message : "SMTP send failed.";
              batchState.failed += 1;
              batchState.errors.push({
                companyName: item.companyName,
                email: item.recipientEmail,
                error: sendErr,
              });
            }

            await prisma.outreachLog.create({
              data: {
                companyLeadId: item.leadId,
                recipientEmail: item.recipientEmail,
                stepNumber,
                subject,
                body: renderedBody,
                status: sendStatus,
                errorMessage: sendErr,
                sentByUserId: auth.user.id,
              },
            });

            const sentCount = await prisma.outreachLog.count({
              where: {
                companyLeadId: item.leadId,
                status: "SENT",
              },
            });

            await prisma.companyLead.update({
              where: { id: item.leadId },
              data: {
                emailsSentCount: sentCount,
                ...(sendStatus === "SENT"
                  ? {
                      lastEmailedAt: new Date(),
                      ...(item.currentStatus === LeadStatus.NEW
                        ? { status: LeadStatus.CONTACTED }
                        : {}),
                    }
                  : {}),
                updatedByUserId: auth.user.id,
              },
            });

            await recordActivityLog({
              userId: auth.user.id,
              companyLeadId: item.leadId,
              action:
                sendStatus === "SENT" ? "BULK_EMAIL_SENT" : "BULK_EMAIL_FAILED",
              details: `Bulk email (Step ${stepNumber}) ${
                sendStatus === "SENT" ? "sent" : "failed"
              } to ${item.recipientEmail} (${item.companyName}).`,
              metadata: { batchId, stepNumber, recipientEmail: item.recipientEmail },
            });

            // Safe rate-limited staggered delay (450ms between SMTP sends)
            if (i < sendQueue.length - 1) {
              await sleep(450);
            }
          }

          batchState.currentCompany = null;
          batchState.status = "COMPLETED";
          batchState.completedAt = new Date().toISOString();
        } catch (err) {
          batchState.status = "FAILED";
          batchState.completedAt = new Date().toISOString();
          batchState.errors.push({
            companyName: "Batch Runner",
            email: "",
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })();
    });
  }

  return NextResponse.json(
    {
      batchId,
      batch: batchState,
    },
    { status: 202 }
  );
}
