import { prisma } from "@/lib/prisma";
import { recordActivityLog, recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { buildStaticOutreachTemplate } from "@/lib/industryDomains";
import {
  GEMINI_PITCH_MODEL,
  generatePitchWithGemini,
} from "@/services/geminiService";

export interface GeneratePitchResult {
  outreachPitch: string;
  model: string;
  usedFallback: boolean;
}

/**
 * Generates an explicit B2B recruitment pitch via Gemini ONLY when requested
 * by a user clicking "Generate AI Pitch" (routed to gemini-3.8-flash).
 */
export async function generateExplicitLeadPitch(params: {
  companyLeadId: string;
  userId: string;
  userEmail: string;
}): Promise<GeneratePitchResult> {
  const lead = await prisma.companyLead.findUnique({
    where: { id: params.companyLeadId },
    include: {
      jobSignals: { orderBy: { discoveredAt: "desc" }, take: 5 },
      decisionMakers: { orderBy: { createdAt: "asc" }, take: 2 },
    },
  });

  if (!lead) {
    throw new Error(`CompanyLead not found: ${params.companyLeadId}`);
  }

  const activeModel = GEMINI_PITCH_MODEL;
  const primaryDm = lead.decisionMakers[0];
  const fallbackPitch = buildStaticOutreachTemplate({
    companyName: lead.companyName,
    industryDomain: lead.industryDomain,
    jobTitle: lead.jobSignals[0]?.jobTitle,
    contactName: primaryDm?.fullName,
  });

  const rolesSummary = lead.jobSignals
    .map(
      (j) =>
        `- ${j.jobTitle} (${j.location}, ${j.portalSource}${
          j.urgencySignals ? `, urgency: ${j.urgencySignals}` : ""
        })`
    )
    .join("\n");

  const startedAt = Date.now();
  try {
    const { pitch, model, tokensSent, tokensReceived, totalTokens } =
      await generatePitchWithGemini({
        companyName: lead.companyName,
        industryDomain: lead.industryDomain,
        primaryContactName: primaryDm?.fullName,
        primaryContactDesignation: primaryDm?.designation,
        rolesSummary,
        fallbackPitch,
        modelOverride: activeModel,
      });

    await prisma.companyLead.update({
      where: { id: lead.id },
      data: {
        outreachPitch: pitch,
        updatedByUserId: params.userId,
      },
    });

    await Promise.all([
      recordApiUsage({
        provider: "gemini",
        operation: "generateExplicitPitch",
        modelOrActor: model,
        status: "SUCCESS",
        tokensSent,
        tokensReceived,
        totalTokens,
        unitsCount: 1,
        durationMs: Date.now() - startedAt,
        userId: params.userId,
      }),
      recordActivityLog({
        userId: params.userId,
        companyLeadId: lead.id,
        action: "AI_PITCH_GENERATED",
        details: `${params.userEmail} generated AI pitch for ${lead.companyName} using ${model}.`,
        metadata: { model, totalTokens },
      }),
    ]);

    return {
      outreachPitch: pitch,
      model,
      usedFallback: false,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await Promise.all([
      recordApiUsage({
        provider: "gemini",
        operation: "generateExplicitPitch",
        modelOrActor: activeModel,
        status: "ERROR",
        unitsCount: 1,
        durationMs: Date.now() - startedAt,
        errorMessage: msg,
        userId: params.userId,
      }),
      recordAppLog({
        level: "ERROR",
        source: "gemini",
        message: `Explicit pitch generation failed for ${lead.companyName}: ${msg}`,
        metadata: { leadId: lead.id, userId: params.userId, model: activeModel },
      }),
    ]);
    throw err;
  }
}
