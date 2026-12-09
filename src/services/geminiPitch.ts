import { GoogleGenAI } from "@google/genai";
import { prisma } from "@/lib/prisma";
import { getConfiguredGeminiModel } from "@/lib/settings";
import { recordActivityLog, recordApiUsage, recordAppLog } from "@/lib/telemetry";
import { buildStaticOutreachTemplate } from "@/lib/industryDomains";

export interface GeneratePitchResult {
  outreachPitch: string;
  model: string;
  usedFallback: boolean;
}

/**
 * Generates an explicit B2B recruitment pitch via Gemini ONLY when requested
 * by a user clicking "Generate AI Pitch".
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

  const activeModel = await getConfiguredGeminiModel();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  const primaryDm = lead.decisionMakers[0];
  const fallbackPitch = buildStaticOutreachTemplate({
    companyName: lead.companyName,
    industryDomain: lead.industryDomain,
    jobTitle: lead.jobSignals[0]?.jobTitle,
    contactName: primaryDm?.fullName,
  });

  if (!apiKey || apiKey === "your-gemini-api-key-here") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Use the static outreach template or configure GEMINI_API_KEY."
    );
  }

  const rolesSummary = lead.jobSignals
    .map(
      (j) =>
        `- ${j.jobTitle} (${j.location}, ${j.portalSource}${
          j.urgencySignals ? `, urgency: ${j.urgencySignals}` : ""
        })`
    )
    .join("\n");

  const prompt = `Write a hyper-personalized, 3-sentence B2B outreach message from a specialized recruitment/staffing agency to ${
    primaryDm ? `${primaryDm.fullName} (${primaryDm.designation})` : "the hiring team"
  } at "${lead.companyName}" (Industry Domain: ${lead.industryDomain}).

Open roles observed:
${rolesSummary || "- Active hiring"}

Requirements:
- Exactly 3 concise, high-signal sentences suitable for WhatsApp or Email.
- Reference ${lead.companyName} and at least one exact open role / urgency signal.
- Zero generic marketing fluff or placeholders like [Your Name]. Return plain text only.`;

  const startedAt = Date.now();
  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await ai.models.generateContent({
      model: activeModel,
      contents: prompt,
      config: { temperature: 0.4 },
    });

    const usage = response.usageMetadata;
    const tokensSent = usage?.promptTokenCount ?? 0;
    const tokensReceived =
      (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0);
    const totalTokens = usage?.totalTokenCount ?? tokensSent + tokensReceived;

    const pitch = response.text?.trim() || fallbackPitch;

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
        modelOrActor: activeModel,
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
        details: `${params.userEmail} generated AI pitch for ${lead.companyName} using ${activeModel}.`,
        metadata: { model: activeModel, totalTokens },
      }),
    ]);

    return {
      outreachPitch: pitch,
      model: activeModel,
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
