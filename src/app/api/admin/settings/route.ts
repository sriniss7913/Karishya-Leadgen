import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import {
  getAppSettings,
  getPipelineConfig,
  setConfiguredGeminiModel,
  updatePipelineConfig,
  type PerActorRawLimitMap,
} from "@/lib/settings";
import { GEMINI_FLASH_MODELS, isSupportedGeminiModel } from "@/lib/utils";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    const [settings, pipelineConfig] = await Promise.all([
      getAppSettings(),
      getPipelineConfig(),
    ]);
    return NextResponse.json({
      ...settings,
      pipelineConfig,
      supportedModels: GEMINI_FLASH_MODELS,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/admin/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to load admin settings." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);

    let body: {
      geminiModel?: string;
      active_ai_model?: string;
      pipelineConfig?: {
        targetLeadsPerRun?: number;
        targetLeadsPerPortal?: number;
        perActorRawLimit?: Partial<PerActorRawLimitMap>;
        enableGoogleMapsPhoneFallback?: boolean;
        googleMapsMaxLookupsPerRun?: number;
        enableHarvestDecisionMakerFallback?: boolean;
        harvestMaxCompaniesPerRun?: number;
        apifyApiToken?: string;
        contactOutApiKey?: string;
        signalHireApiKey?: string;
        hunterApiKey?: string;
        serperApiKey?: string;
        getProspectApiKey?: string;
      };
    };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const requestedModel = (body.active_ai_model ?? body.geminiModel)?.trim();
    const hasPipelineUpdate = Boolean(body.pipelineConfig);

    if (!requestedModel && !hasPipelineUpdate) {
      return NextResponse.json(
        { error: "Provide active_ai_model or pipelineConfig to update." },
        { status: 400 }
      );
    }

    let settings = await getAppSettings();
    let pipelineConfig = await getPipelineConfig();

    if (requestedModel) {
      if (!isSupportedGeminiModel(requestedModel)) {
        return NextResponse.json(
          {
            error: `Unsupported Gemini model. Allowed values: ${GEMINI_FLASH_MODELS.map(
              (m) => m.id
            ).join(", ")}`,
          },
          { status: 400 }
        );
      }

      settings = await setConfiguredGeminiModel(requestedModel, admin.email);

      await Promise.all([
        recordAppLog({
          level: "INFO",
          source: "admin",
          message: `Admin ${admin.email} updated SystemSetting active_ai_model to ${settings.active_ai_model}`,
          metadata: { adminId: admin.id, active_ai_model: settings.active_ai_model },
        }),
        recordActivityLog({
          userId: admin.id,
          action: "AI_MODEL_SWITCHED",
          details: `Admin ${admin.email} switched active_ai_model to ${settings.active_ai_model}.`,
          metadata: { active_ai_model: settings.active_ai_model },
        }),
      ]);
    }

    if (hasPipelineUpdate && body.pipelineConfig) {
      pipelineConfig = await updatePipelineConfig(
        body.pipelineConfig,
        admin.email
      );

      await Promise.all([
        recordAppLog({
          level: "INFO",
          source: "admin",
          message: `Admin ${admin.email} updated PipelineConfig (targetLeadsPerRun=${pipelineConfig.targetLeadsPerRun}, targetLeadsPerPortal=${pipelineConfig.targetLeadsPerPortal}, actorLimits=${JSON.stringify(
            pipelineConfig.perActorRawLimit
          )})`,
          metadata: { adminId: admin.id, pipelineConfig },
        }),
        recordActivityLog({
          userId: admin.id,
          action: "PIPELINE_CONFIG_UPDATED",
          details: `Admin ${admin.email} updated pipeline rate limits: ${pipelineConfig.targetLeadsPerRun} leads/run, ${pipelineConfig.targetLeadsPerPortal}/portal.`,
          metadata: { pipelineConfig },
        }),
      ]);
    }

    return NextResponse.json({
      ...settings,
      pipelineConfig,
      supportedModels: GEMINI_FLASH_MODELS,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("PATCH /api/admin/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to update admin settings." },
      { status: 500 }
    );
  }
}
