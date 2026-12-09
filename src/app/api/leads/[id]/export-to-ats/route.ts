import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { guardApprovedUser } from "@/lib/auth";
import { recordActivityLog, recordApiUsage, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function buildAtsExportPayload(lead: {
  id: string;
  companyName: string;
  normalizedName: string;
  website: string | null;
  industry: string | null;
  companySize: string | null;
  leadScore: number;
  status: LeadStatus;
  outreachPitch: string;
  jobSignals: Array<{
    id: string;
    jobTitle: string;
    location: string;
    portalSource: string;
    jobUrl: string;
    urgencySignals: string;
    postedTimeframe: string | null;
    discoveredAt: Date;
  }>;
  decisionMakers: Array<{
    id: string;
    fullName: string;
    designation: string;
    email: string | null;
    phoneOrWhatsapp: string | null;
    linkedinProfileUrl: string | null;
    confidenceNote: string;
  }>;
}) {
  return {
    schemaVersion: "1.0",
    exportedAt: new Date().toISOString(),
    sourceSystem: "karishya-ai-leadgen",
    clientAccount: {
      externalLeadId: lead.id,
      companyName: lead.companyName,
      normalizedKey: lead.normalizedName,
      website: lead.website,
      industry: lead.industry,
      companySize: lead.companySize,
      accountStatus: "ACTIVE_CLIENT_LEAD",
      leadScore: lead.leadScore,
    },
    hiringMandates: lead.jobSignals.map((job) => ({
      externalJobId: job.id,
      title: job.jobTitle,
      location: job.location,
      sourcePortal: job.portalSource,
      sourceUrl: job.jobUrl,
      urgencyNotes: job.urgencySignals,
      postedTimeframe: job.postedTimeframe,
      discoveredAt: job.discoveredAt.toISOString(),
    })),
    contacts: lead.decisionMakers.map((dm) => ({
      externalContactId: dm.id,
      fullName: dm.fullName,
      title: dm.designation,
      email: dm.email,
      phone: dm.phoneOrWhatsapp,
      linkedinUrl: dm.linkedinProfileUrl,
      verificationNote: dm.confidenceNote,
    })),
    outreachContext: {
      draftedPitch: lead.outreachPitch,
    },
  };
}

export async function GET(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;
  try {
    const lead = await prisma.companyLead.findUnique({
      where: { id },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!lead) {
      return NextResponse.json({ error: "Lead not found." }, { status: 404 });
    }
    return NextResponse.json({
      lead,
      atsPayload: buildAtsExportPayload(lead),
    });
  } catch (err) {
    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `GET /api/leads/${id}/export-to-ats failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
    return NextResponse.json(
      { error: "Failed to build ATS export payload." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await context.params;

  try {
    const lead = await prisma.companyLead.update({
      where: { id },
      data: {
        status: LeadStatus.CONVERTED_TO_CLIENT,
        updatedByUserId: auth.user.id,
      },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
        createdByUser: { select: { id: true, fullName: true, email: true } },
        updatedByUser: { select: { id: true, fullName: true, email: true } },
      },
    });

    await recordActivityLog({
      userId: auth.user.id,
      companyLeadId: lead.id,
      action: "ATS_EXPORT",
      details: `${auth.user.email} pushed ${lead.companyName} to HR ATS Clients.`,
    });

    const atsPayload = buildAtsExportPayload(lead);

    let webhookDispatched = false;
    const webhookUrl = process.env.ATS_WEBHOOK_URL?.trim();
    if (webhookUrl) {
      const startedAt = Date.now();
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(atsPayload),
        });
        webhookDispatched = res.ok;
        await recordApiUsage({
          provider: "ats_webhook",
          operation: "export_webhook",
          modelOrActor: webhookUrl,
          status: res.ok ? "SUCCESS" : "ERROR",
          httpStatus: res.status,
          unitsCount: 1,
          durationMs: Date.now() - startedAt,
          errorMessage: res.ok ? null : `HTTP ${res.status}`,
          userId: auth.user.id,
        });
        if (!res.ok) {
          await recordAppLog({
            level: "WARN",
            source: "ats_webhook",
            message: `ATS webhook returned HTTP ${res.status} for lead ${lead.companyName}`,
            metadata: { leadId: lead.id, status: res.status },
          });
        }
      } catch (webhookErr) {
        const msg =
          webhookErr instanceof Error ? webhookErr.message : String(webhookErr);
        await recordApiUsage({
          provider: "ats_webhook",
          operation: "export_webhook",
          modelOrActor: webhookUrl,
          status: "ERROR",
          durationMs: Date.now() - startedAt,
          errorMessage: msg,
          userId: auth.user.id,
        });
        await recordAppLog({
          level: "ERROR",
          source: "ats_webhook",
          message: `ATS webhook forward failed for ${lead.companyName}: ${msg}`,
          metadata: { leadId: lead.id },
        });
      }
    }

    return NextResponse.json({
      exported: true,
      webhookDispatched,
      lead,
      atsPayload,
    });
  } catch (err) {
    await recordAppLog({
      level: "ERROR",
      source: "api",
      message: `POST /api/leads/${id}/export-to-ats failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
    return NextResponse.json(
      { error: "Failed to export lead to HR ATS." },
      { status: 500 }
    );
  }
}
