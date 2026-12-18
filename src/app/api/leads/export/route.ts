import { NextRequest, NextResponse } from "next/server";
import { guardApprovedUser } from "@/lib/auth";
import {
  getDomainFilterValues,
} from "@/lib/industryDomains";
import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";
import { uploadBufferToS3 } from "@/services/s3StorageService";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  const str = String(value ?? "").replace(/\r?\n/g, " ").trim();
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function POST(req: NextRequest) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  let body: {
    industryDomain?: string;
    status?: string;
    portal?: string;
    location?: string;
    minScore?: number;
    search?: string;
    leadIds?: string[];
  } = {};

  try {
    const raw = await req.text();
    if (raw.trim()) body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const leads = await prisma.companyLead.findMany({
      where: {
        isBlacklisted: false,
        isConsultancy: false,
        deletedAt: null,
        ...(Array.isArray(body.leadIds) && body.leadIds.length > 0
          ? { id: { in: body.leadIds } }
          : {}),
        ...(body.industryDomain && body.industryDomain !== "ALL"
          ? { industryDomain: { in: getDomainFilterValues(body.industryDomain) } }
          : {}),
        ...(body.status && body.status !== "ALL"
          ? { status: body.status as never }
          : {}),
        ...(body.minScore && Number(body.minScore) > 0
          ? { leadScore: { gte: Number(body.minScore) } }
          : {}),
        ...(body.search?.trim()
          ? {
              OR: [
                {
                  companyName: {
                    contains: body.search.trim(),
                    mode: "insensitive",
                  },
                },
                {
                  industryDomain: {
                    contains: body.search.trim(),
                    mode: "insensitive",
                  },
                },
              ],
            }
          : {}),
        ...(body.portal || body.location?.trim()
          ? {
              jobSignals: {
                some: {
                  ...(body.portal && body.portal !== "ALL"
                    ? { portalSource: body.portal }
                    : {}),
                  ...(body.location?.trim()
                    ? {
                        location: {
                          contains: body.location.trim(),
                          mode: "insensitive",
                        },
                      }
                    : {}),
                },
              },
            }
          : {}),
      },
      include: {
        jobSignals: { orderBy: { discoveredAt: "desc" } },
        decisionMakers: { orderBy: { createdAt: "asc" } },
      },
      orderBy: [{ leadScore: "desc" }, { updatedAt: "desc" }],
      take: 1000,
    });

    const headers = [
      "Company",
      "Industry Domain",
      "Industry Detail",
      "Urgency",
      "Decision Maker",
      "Email",
      "Email Status",
      "Phone/WhatsApp",
      "Secondary Email",
      "Secondary Email Source",
      "Secondary Phone",
      "Secondary Phone Source",
      "Hunter Email",
      "Hunter Phone",
      "Serper Email",
      "Serper Phone",
      "GetProspect Email",
      "GetProspect Phone",
      "Source Portal",
      "Location",
      "Status",
      "Lead Score",
      "Outreach Pitch",
    ];

    const rows = leads.map((lead) => {
      const dm = lead.decisionMakers[0];
      const job = lead.jobSignals[0];
      const urgency = Array.from(
        new Set(lead.jobSignals.map((j) => j.urgencySignals).filter(Boolean))
      ).join("; ");
      const portals = Array.from(
        new Set(lead.jobSignals.map((j) => j.portalSource).filter(Boolean))
      ).join(", ");

      return [
        csvCell(lead.companyName),
        csvCell(lead.industryDomain),
        csvCell(lead.industry ?? ""),
        csvCell(urgency),
        csvCell(dm ? `${dm.fullName} (${dm.designation})` : ""),
        csvCell(dm?.email ?? ""),
        csvCell(dm?.emailStatus ?? ""),
        csvCell(dm?.phoneOrWhatsapp ?? ""),
        csvCell(lead.secondaryEmail ?? dm?.secondaryEmail ?? ""),
        csvCell(lead.secondaryEmailSource ?? dm?.verificationSource ?? ""),
        csvCell(lead.secondaryPhone ?? dm?.secondaryPhone ?? ""),
        csvCell(lead.secondaryPhoneSource ?? dm?.verificationSource ?? ""),
        csvCell(lead.hunterEmail ?? ""),
        csvCell(lead.hunterPhone ?? ""),
        csvCell(lead.serperEmail ?? ""),
        csvCell(lead.serperPhone ?? ""),
        csvCell(lead.getProspectEmail ?? ""),
        csvCell(lead.getProspectPhone ?? ""),
        csvCell(portals),
        csvCell(job?.location ?? ""),
        csvCell(lead.status),
        csvCell(lead.leadScore),
        csvCell(lead.outreachPitch),
      ].join(",");
    });

    const csvContent = [headers.map(csvCell).join(","), ...rows].join("\r\n");
    const dateStamp = new Date().toISOString().slice(0, 10);
    const key = `exports/${dateStamp}/leads-export-${Date.now()}.csv`;

    const uploaded = await uploadBufferToS3({
      key,
      body: csvContent,
      contentType: "text/csv; charset=utf-8",
    });

    await Promise.all([
      recordActivityLog({
        userId: auth.user.id,
        action: "CSV_EXPORT",
        details: `${auth.user.email} exported ${leads.length} lead(s) to CSV (${
          uploaded.skipped ? "local fallback" : uploaded.key
        }).`,
        metadata: { count: leads.length, s3Key: uploaded.key, skippedS3: uploaded.skipped },
      }),
      recordAppLog({
        level: "INFO",
        source: "export",
        message: `Exported ${leads.length} leads CSV (${uploaded.key}, S3 skipped=${uploaded.skipped}).`,
        metadata: { userId: auth.user.id, count: leads.length },
      }),
    ]);

    return NextResponse.json({
      ok: true,
      count: leads.length,
      s3Key: uploaded.key,
      downloadUrl: uploaded.url,
      skippedS3: uploaded.skipped,
      fileName: `karishya-leads-${dateStamp}.csv`,
      csvContent: uploaded.skipped ? csvContent : undefined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordAppLog({
      level: "ERROR",
      source: "export",
      message: `POST /api/leads/export failed: ${msg}`,
      metadata: { userId: auth.user.id },
    });
    return NextResponse.json(
      { error: "Failed to export leads CSV." },
      { status: 500 }
    );
  }
}
