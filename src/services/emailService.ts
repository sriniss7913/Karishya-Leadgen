import nodemailer from "nodemailer";
import {
  getEffectiveEmailSenderConfig,
  type EmailSenderConfigDTO,
} from "@/lib/emailSettings";
export {
  FOLLOWUP_STEP_TEMPLATES,
  renderOutreachTemplate,
  type FollowUpTemplateSpec,
  type OutreachTemplateVars,
} from "@/lib/emailTemplates";

export async function sendOutreachEmail(params: {
  to: string;
  subject: string;
  body: string;
  overrideConfig?: Partial<EmailSenderConfigDTO>;
}): Promise<{ messageId: string; fromAddress: string }> {
  const dbCfg = await getEffectiveEmailSenderConfig();
  const cfg: EmailSenderConfigDTO = {
    ...dbCfg,
    ...(params.overrideConfig ?? {}),
    smtpPass:
      params.overrideConfig?.smtpPass &&
      params.overrideConfig.smtpPass !== "••••••••"
        ? params.overrideConfig.smtpPass
        : dbCfg.smtpPass,
  };

  if (!cfg.senderEmail || !cfg.smtpHost || !cfg.smtpUser || !cfg.smtpPass) {
    throw new Error(
      "Outreach Sender Email / SMTP credentials are incomplete. Ask an Admin to configure Outreach Sender Email Settings in the Admin Panel."
    );
  }

  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth: {
      user: cfg.smtpUser,
      pass: cfg.smtpPass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  const fromHeader = cfg.senderName
    ? `"${cfg.senderName.replace(/"/g, "")}" <${cfg.senderEmail}>`
    : cfg.senderEmail;

  const info = await transporter.sendMail({
    from: fromHeader,
    to: params.to.trim(),
    ...(cfg.replyToEmail ? { replyTo: cfg.replyToEmail } : {}),
    subject: params.subject.trim(),
    text: params.body,
  });

  return {
    messageId: info.messageId || `sent-${Date.now()}`,
    fromAddress: cfg.senderEmail,
  };
}
