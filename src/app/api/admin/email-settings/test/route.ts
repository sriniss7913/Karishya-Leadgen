import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { sendOutreachEmail } from "@/services/emailService";
import { recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);

    let body: {
      toEmail?: string;
      senderName?: string;
      senderEmail?: string;
      replyToEmail?: string | null;
      smtpHost?: string;
      smtpPort?: number;
      smtpUser?: string;
      smtpPass?: string;
      smtpSecure?: boolean;
    } = {};

    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const targetEmail = body.toEmail?.trim() || admin.email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      return NextResponse.json(
        { error: "Please provide a valid test recipient email address." },
        { status: 400 }
      );
    }

    const result = await sendOutreachEmail({
      to: targetEmail,
      subject: "Karishya LeadGen — SMTP Sender Test Email",
      body: `Hello,\n\nThis is a verification email confirming your Karishya LeadGen Outreach Sender Email & SMTP settings are working.\n\nTriggered by: ${admin.email}\nTimestamp: ${new Date().toISOString()}\n`,
      overrideConfig: {
        ...(body.senderName !== undefined ? { senderName: body.senderName } : {}),
        ...(body.senderEmail !== undefined ? { senderEmail: body.senderEmail } : {}),
        ...(body.replyToEmail !== undefined ? { replyToEmail: body.replyToEmail } : {}),
        ...(body.smtpHost !== undefined ? { smtpHost: body.smtpHost } : {}),
        ...(typeof body.smtpPort === "number" ? { smtpPort: body.smtpPort } : {}),
        ...(body.smtpUser !== undefined ? { smtpUser: body.smtpUser } : {}),
        ...(body.smtpPass !== undefined ? { smtpPass: body.smtpPass } : {}),
        ...(body.smtpSecure !== undefined ? { smtpSecure: body.smtpSecure } : {}),
      },
    });

    await recordAppLog({
      level: "INFO",
      source: "admin",
      message: `Admin ${admin.email} sent test email to ${targetEmail} from ${result.fromAddress} (messageId=${result.messageId})`,
    });

    return NextResponse.json({
      sent: true,
      toEmail: targetEmail,
      fromAddress: result.fromAddress,
      messageId: result.messageId,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    const msg =
      err instanceof Error ? err.message : "Failed to send test email.";
    console.error("POST /api/admin/email-settings/test failed:", msg);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
