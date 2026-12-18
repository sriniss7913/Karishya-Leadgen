import { NextRequest, NextResponse } from "next/server";
import { PhoneRevealStatus } from "@prisma/client";
import { guardApprovedUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { recordActivityLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function PATCH(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  let body: { field?: unknown; decisionMakerId?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const field =
    body.field === "email" ||
    body.field === "phone" ||
    body.field === "both" ||
    body.field === "hunterEmail" ||
    body.field === "hunterPhone" ||
    body.field === "serperEmail" ||
    body.field === "serperPhone" ||
    body.field === "getProspectEmail" ||
    body.field === "getProspectPhone"
      ? body.field
      : null;

  if (!field) {
    return NextResponse.json(
      {
        error:
          'field must be "email", "phone", "both", "hunterEmail", "hunterPhone", "serperEmail", "serperPhone", "getProspectEmail", or "getProspectPhone".',
      },
      { status: 400 }
    );
  }

  const lead = await prisma.companyLead.findUnique({
    where: { id },
    include: {
      decisionMakers: { orderBy: { createdAt: "asc" } },
    },
  });

  if (!lead || lead.deletedAt) {
    return NextResponse.json({ error: "Lead not found." }, { status: 404 });
  }

  const dmId =
    typeof body.decisionMakerId === "string"
      ? body.decisionMakerId.trim()
      : "";
  const targetDm =
    (dmId ? lead.decisionMakers.find((d) => d.id === dmId) : null) ??
    lead.decisionMakers[0] ??
    null;

  const emailToPromote =
    field === "hunterEmail"
      ? lead.hunterEmail || null
      : field === "serperEmail"
      ? lead.serperEmail || null
      : field === "getProspectEmail"
      ? lead.getProspectEmail || null
      : targetDm?.secondaryEmail || lead.secondaryEmail || null;
  const phoneToPromote =
    field === "hunterPhone"
      ? lead.hunterPhone || null
      : field === "serperPhone"
      ? lead.serperPhone || null
      : field === "getProspectPhone"
      ? lead.getProspectPhone || null
      : targetDm?.secondaryPhone || lead.secondaryPhone || null;

  const promotedPhoneSource =
    field === "hunterPhone"
      ? "HUNTER"
      : field === "serperPhone"
      ? "SERPER"
      : field === "getProspectPhone"
      ? "GETPROSPECT"
      : lead.secondaryPhoneSource ||
        targetDm?.verificationSource ||
        "VERIFIED_SECONDARY";

  const shouldPromoteEmail =
    (field === "email" ||
      field === "both" ||
      field === "hunterEmail" ||
      field === "serperEmail" ||
      field === "getProspectEmail") &&
    Boolean(emailToPromote);
  const shouldPromotePhone =
    (field === "phone" ||
      field === "both" ||
      field === "hunterPhone" ||
      field === "serperPhone" ||
      field === "getProspectPhone") &&
    Boolean(phoneToPromote);

  if (!shouldPromoteEmail && !shouldPromotePhone) {
    return NextResponse.json(
      { error: "No secondary contact value available to promote." },
      { status: 400 }
    );
  }

  await prisma.$transaction(async (tx) => {
    if (targetDm) {
      await tx.decisionMaker.update({
        where: { id: targetDm.id },
        data: {
          ...(shouldPromoteEmail
            ? { email: emailToPromote, emailStatus: "verified" }
            : {}),
          ...(shouldPromotePhone
            ? {
                phoneOrWhatsapp: phoneToPromote,
                phoneSource: promotedPhoneSource,
                phoneRevealStatus: PhoneRevealStatus.REVEALED,
              }
            : {}),
        },
      });
    } else {
      await tx.decisionMaker.create({
        data: {
          companyLeadId: lead.id,
          fullName: `${lead.companyName} Contact`,
          designation: "Head of HR",
          email: shouldPromoteEmail ? emailToPromote : null,
          emailStatus: shouldPromoteEmail ? "verified" : null,
          phoneOrWhatsapp: shouldPromotePhone ? phoneToPromote : null,
          phoneSource: shouldPromotePhone ? promotedPhoneSource : null,
          phoneRevealStatus: shouldPromotePhone
            ? PhoneRevealStatus.REVEALED
            : PhoneRevealStatus.NOT_REQUESTED,
          confidenceNote: `Promoted from ${
            lead.secondaryEmailSource || lead.secondaryPhoneSource || "secondary"
          }`,
        },
      });
    }

    await tx.companyLead.update({
      where: { id: lead.id },
      data: {
        updatedByUserId: auth.user.id,
      },
    });
  });

  const updatedLead = await prisma.companyLead.findUnique({
    where: { id: lead.id },
    include: {
      jobSignals: { orderBy: { discoveredAt: "desc" } },
      decisionMakers: { orderBy: { createdAt: "asc" } },
      outreachLogs: { orderBy: [{ stepNumber: "asc" }, { sentAt: "desc" }] },
      createdByUser: { select: { id: true, fullName: true, email: true } },
      updatedByUser: { select: { id: true, fullName: true, email: true } },
    },
  });

  await recordActivityLog({
    userId: auth.user.id,
    companyLeadId: lead.id,
    action: "SECONDARY_CONTACT_PROMOTED",
    details: `${auth.user.email} promoted secondary ${field} to primary on ${lead.companyName}.`,
    metadata: {
      field,
      promotedEmail: shouldPromoteEmail ? emailToPromote : null,
      promotedPhone: shouldPromotePhone ? phoneToPromote : null,
    },
  });

  return NextResponse.json({
    ok: true,
    lead: updatedLead,
  });
}
