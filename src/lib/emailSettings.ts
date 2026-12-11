import { prisma } from "@/lib/prisma";

const GLOBAL_EMAIL_ID = "global";
const MASKED_PASS_SENTINEL = "••••••••";

export interface EmailSenderConfigDTO {
  senderName: string;
  senderEmail: string;
  replyToEmail: string | null;
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
  hasSmtpPass: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

function getEnvFallbackEmailConfig() {
  const port = Number.parseInt(process.env.SMTP_PORT || "587", 10);
  return {
    senderName:
      process.env.SMTP_FROM_NAME?.trim() || "Karishya Recruitment",
    senderEmail:
      process.env.SMTP_FROM_EMAIL?.trim() ||
      process.env.SMTP_USER?.trim() ||
      "",
    replyToEmail: process.env.SMTP_REPLY_TO?.trim() || null,
    smtpHost: process.env.SMTP_HOST?.trim() || "",
    smtpPort: Number.isFinite(port) && port > 0 ? port : 587,
    smtpUser: process.env.SMTP_USER?.trim() || "",
    smtpPass: process.env.SMTP_PASS?.trim() || "",
    smtpSecure: process.env.SMTP_SECURE === "true" || port === 465,
  };
}

/**
 * Loads active EmailSenderConfig from PostgreSQL, falling back to env vars only for blank fields.
 */
export async function getEffectiveEmailSenderConfig(): Promise<EmailSenderConfigDTO> {
  const env = getEnvFallbackEmailConfig();
  try {
    const row = await prisma.emailSenderConfig.findUnique({
      where: { id: GLOBAL_EMAIL_ID },
    });
    if (!row) {
      return {
        ...env,
        hasSmtpPass: Boolean(env.smtpPass),
        updatedBy: null,
        updatedAt: null,
      };
    }

    const smtpPass = row.smtpPass?.trim() || env.smtpPass;
    const smtpPort = row.smtpPort > 0 ? row.smtpPort : env.smtpPort;
    return {
      senderName: row.senderName?.trim() || env.senderName,
      senderEmail: row.senderEmail?.trim() || env.senderEmail,
      replyToEmail: row.replyToEmail?.trim() || env.replyToEmail,
      smtpHost: row.smtpHost?.trim() || env.smtpHost,
      smtpPort,
      smtpUser: row.smtpUser?.trim() || env.smtpUser,
      smtpPass,
      smtpSecure: row.smtpHost?.trim() ? row.smtpSecure : env.smtpSecure,
      hasSmtpPass: Boolean(smtpPass),
      updatedBy: row.updatedBy ?? null,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  } catch {
    return {
      ...env,
      hasSmtpPass: Boolean(env.smtpPass),
      updatedBy: null,
      updatedAt: null,
    };
  }
}

export function sanitizeEmailSenderConfigForUi(
  cfg: EmailSenderConfigDTO
): Omit<EmailSenderConfigDTO, "smtpPass"> & { smtpPass: string } {
  return {
    ...cfg,
    smtpPass: cfg.hasSmtpPass ? MASKED_PASS_SENTINEL : "",
  };
}

export async function updateEmailSenderConfig(
  input: {
    senderName?: string;
    senderEmail?: string;
    replyToEmail?: string | null;
    smtpHost?: string;
    smtpPort?: number;
    smtpUser?: string;
    smtpPass?: string;
    smtpSecure?: boolean;
  },
  adminEmail: string
): Promise<EmailSenderConfigDTO> {
  const existing = await prisma.emailSenderConfig.findUnique({
    where: { id: GLOBAL_EMAIL_ID },
  });
  const currentEffective = await getEffectiveEmailSenderConfig();

  const rawPass = input.smtpPass?.trim() ?? "";
  const resolvedPass =
    rawPass && rawPass !== MASKED_PASS_SENTINEL
      ? rawPass
      : existing?.smtpPass || currentEffective.smtpPass || "";

  const portNum =
    typeof input.smtpPort === "number" && Number.isFinite(input.smtpPort) && input.smtpPort > 0
      ? Math.min(65535, Math.round(input.smtpPort))
      : currentEffective.smtpPort;

  const saved = await prisma.emailSenderConfig.upsert({
    where: { id: GLOBAL_EMAIL_ID },
    update: {
      senderName:
        input.senderName !== undefined
          ? input.senderName.trim() || "Karishya Recruitment"
          : currentEffective.senderName,
      senderEmail:
        input.senderEmail !== undefined
          ? input.senderEmail.trim()
          : currentEffective.senderEmail,
      replyToEmail:
        input.replyToEmail !== undefined
          ? input.replyToEmail?.trim() || null
          : currentEffective.replyToEmail,
      smtpHost:
        input.smtpHost !== undefined
          ? input.smtpHost.trim()
          : currentEffective.smtpHost,
      smtpPort: portNum,
      smtpUser:
        input.smtpUser !== undefined
          ? input.smtpUser.trim()
          : currentEffective.smtpUser,
      smtpPass: resolvedPass,
      smtpSecure:
        input.smtpSecure !== undefined
          ? Boolean(input.smtpSecure)
          : portNum === 465,
      updatedBy: adminEmail,
    },
    create: {
      id: GLOBAL_EMAIL_ID,
      senderName: input.senderName?.trim() || currentEffective.senderName,
      senderEmail: input.senderEmail?.trim() || currentEffective.senderEmail,
      replyToEmail: input.replyToEmail?.trim() || currentEffective.replyToEmail,
      smtpHost: input.smtpHost?.trim() || currentEffective.smtpHost,
      smtpPort: portNum,
      smtpUser: input.smtpUser?.trim() || currentEffective.smtpUser,
      smtpPass: resolvedPass,
      smtpSecure:
        input.smtpSecure !== undefined
          ? Boolean(input.smtpSecure)
          : portNum === 465,
      updatedBy: adminEmail,
    },
  });

  return {
    senderName: saved.senderName,
    senderEmail: saved.senderEmail,
    replyToEmail: saved.replyToEmail,
    smtpHost: saved.smtpHost,
    smtpPort: saved.smtpPort,
    smtpUser: saved.smtpUser,
    smtpPass: saved.smtpPass,
    smtpSecure: saved.smtpSecure,
    hasSmtpPass: Boolean(saved.smtpPass),
    updatedBy: saved.updatedBy,
    updatedAt: saved.updatedAt.toISOString(),
  };
}
