import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { recordActivityLog } from "@/lib/telemetry";
import { sendOutreachEmail } from "@/services/emailService";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  let body: {
    stepNumber?: number;
    recipientEmail?: string;
    subject?: string;
    body?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const stepNumber =
    body.stepNumber === 2 ? 2 : body.stepNumber === 3 ? 3 : 1;
  const subject = body.subject?.trim();
  const emailBody = body.body?.trim();

  if (!subject || !emailBody) {
    return NextResponse.json(
      { error: "Subject and email body are required." },
      { status: 400 }
    );
  }

  try {
    const existingLead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        decisionMakers: { orderBy: { createdAt: "asc" } },
      },
    });

    if (!existingLead) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }

    const recipientEmail =
      body.recipientEmail?.trim() ||
      existingLead.decisionMakers.find((d) =>
        d.email?.toLowerCase().endsWith("@gmail.com")
      )?.email?.trim() ||
      existingLead.decisionMakers.find((d) => Boolean(d.email?.trim()))?.email?.trim() ||
      "";

    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      return NextResponse.json(
        { error: "Please provide a valid recipient email address." },
        { status: 400 }
      );
    }

    let sendStatus: "SENT" | "FAILED" = "SENT";
    let sendError: string | null = null;

    try {
      await sendOutreachEmail({
        to: recipientEmail,
        subject,
        body: emailBody,
      });
    } catch (smtpErr) {
      sendStatus = "FAILED";
      sendError =
        smtpErr instanceof Error ? smtpErr.message : "SMTP delivery failed.";
    }

    const logEntry = await prisma.outreachLog.create({
      data: {
        companyLeadId: existingLead.id,
        recipientEmail: recipientEmail.toLowerCase(),
        stepNumber,
        subject,
        body: emailBody,
        status: sendStatus,
        errorMessage: sendError,
        sentByUserId: auth.user.id,
      },
    });

    const sentCount = await prisma.outreachLog.count({
      where: {
        companyLeadId: existingLead.id,
        status: "SENT",
      },
    });

    const updatedLead = await prisma.companyLead.update({
      where: { id: existingLead.id },
      data: {
        emailsSentCount: sentCount,
        ...(sendStatus === "SENT"
          ? {
              lastEmailedAt: new Date(),
              ...(existingLead.status === LeadStatus.NEW
                ? { status: LeadStatus.CONTACTED }
                : {}),
            }
          : {}),
        updatedByUserId: auth.user.id,
      },
      include: {
        jobSignals: { orderBy: [{ postedAt: "desc" }, { discoveredAt: "desc" }] },
        decisionMakers: { orderBy: { createdAt: "asc" } },
        outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
        createdByUser: { select: { id: true, fullName: true, email: true } },
        updatedByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    await recordActivityLog({
      userId: auth.user.id,
      companyLeadId: existingLead.id,
      action:
        sendStatus === "SENT" ? "FOLLOWUP_EMAIL_SENT" : "FOLLOWUP_EMAIL_FAILED",
      details: `${auth.user.email} ${
        sendStatus === "SENT" ? "sent" : "failed sending"
      } Follow-Up ${stepNumber} to ${recipientEmail} (${existingLead.companyName}).`,
      metadata: {
        stepNumber,
        recipientEmail,
        status: sendStatus,
        error: sendError,
      },
    });

    if (sendStatus === "FAILED") {
      return NextResponse.json(
        { error: sendError || "Failed to send follow-up email.", lead: updatedLead, log: logEntry },
        { status: 502 }
      );
    }

    return NextResponse.json({
      sent: true,
      lead: updatedLead,
      log: logEntry,
    });
  } catch (err) {
    console.error(`POST /api/leads/${id}/send-followup failed:`, err);
    return NextResponse.json(
      { error: "Failed to process follow-up email." },
      { status: 500 }
    );
  }
}
