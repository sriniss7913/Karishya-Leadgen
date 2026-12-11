import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import {
  getEffectiveEmailSenderConfig,
  sanitizeEmailSenderConfigForUi,
  updateEmailSenderConfig,
} from "@/lib/emailSettings";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    const config = await getEffectiveEmailSenderConfig();
    return NextResponse.json({
      config: sanitizeEmailSenderConfigForUi(config),
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/admin/email-settings failed:", err);
    return NextResponse.json(
      { error: "Failed to load outreach email sender settings." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);

    let body: {
      senderName?: string;
      senderEmail?: string;
      replyToEmail?: string | null;
      smtpHost?: string;
      smtpPort?: number;
      smtpUser?: string;
      smtpPass?: string;
      smtpSecure?: boolean;
    };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    if (
      body.senderEmail !== undefined &&
      body.senderEmail.trim() &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.senderEmail.trim())
    ) {
      return NextResponse.json(
        { error: "Please provide a valid Source Sender Email address." },
        { status: 400 }
      );
    }

    const updated = await updateEmailSenderConfig(body, admin.email);

    await Promise.all([
      recordAppLog({
        level: "INFO",
        source: "admin",
        message: `Admin ${admin.email} updated EmailSenderConfig (from=${updated.senderEmail}, host=${updated.smtpHost}:${updated.smtpPort})`,
        metadata: {
          adminId: admin.id,
          senderEmail: updated.senderEmail,
          smtpHost: updated.smtpHost,
          smtpPort: updated.smtpPort,
        },
      }),
      recordActivityLog({
        userId: admin.id,
        action: "EMAIL_SENDER_CONFIG_UPDATED",
        details: `Admin ${admin.email} updated outreach sender email (${updated.senderEmail}).`,
      }),
    ]);

    return NextResponse.json({
      config: sanitizeEmailSenderConfigForUi(updated),
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("PATCH /api/admin/email-settings failed:", err);
    return NextResponse.json(
      { error: "Failed to save outreach email sender settings." },
      { status: 500 }
    );
  }
}
