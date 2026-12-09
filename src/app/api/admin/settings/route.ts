import { NextRequest, NextResponse } from "next/server";
import { authErrorResponse, requireAdmin } from "@/lib/auth";
import { getAppSettings, setConfiguredGeminiModel } from "@/lib/settings";
import { GEMINI_FLASH_MODELS, isSupportedGeminiModel } from "@/lib/utils";
import { recordActivityLog, recordAppLog } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    const settings = await getAppSettings();
    return NextResponse.json({
      ...settings,
      supportedModels: GEMINI_FLASH_MODELS,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("GET /api/admin/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to load AI engine settings." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);

    let body: { geminiModel?: string; active_ai_model?: string };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
    }

    const requestedModel = (body.active_ai_model ?? body.geminiModel)?.trim();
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

    const settings = await setConfiguredGeminiModel(requestedModel, admin.email);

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

    return NextResponse.json({
      ...settings,
      supportedModels: GEMINI_FLASH_MODELS,
    });
  } catch (err) {
    const authRes = authErrorResponse(err);
    if (authRes) return authRes;
    console.error("PATCH /api/admin/settings failed:", err);
    return NextResponse.json(
      { error: "Failed to update AI engine settings." },
      { status: 500 }
    );
  }
}
