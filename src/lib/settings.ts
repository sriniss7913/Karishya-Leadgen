import { prisma } from "@/lib/prisma";
import {
  DEFAULT_GEMINI_MODEL,
  isSupportedGeminiModel,
  resolveGeminiModel,
  type GeminiFlashModelId,
} from "@/lib/utils";

const SYSTEM_SETTING_MODEL_KEY = "active_ai_model";
const GLOBAL_SETTINGS_ID = "global";

export interface AppSettingsDTO {
  active_ai_model: GeminiFlashModelId;
  geminiModel: GeminiFlashModelId;
  updatedBy: string | null;
  updatedAt: string | null;
}

export async function getConfiguredGeminiModel(): Promise<GeminiFlashModelId> {
  try {
    const sys = await prisma.systemSetting.findUnique({
      where: { key: SYSTEM_SETTING_MODEL_KEY },
    });
    if (sys?.value) {
      return resolveGeminiModel(sys.value);
    }

    const row = await prisma.appSettings.findUnique({
      where: { id: GLOBAL_SETTINGS_ID },
    });
    return resolveGeminiModel(row?.geminiModel);
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

export async function getAppSettings(): Promise<AppSettingsDTO> {
  const [sys, row] = await Promise.all([
    prisma.systemSetting.findUnique({ where: { key: SYSTEM_SETTING_MODEL_KEY } }),
    prisma.appSettings.findUnique({ where: { id: GLOBAL_SETTINGS_ID } }),
  ]);

  const model = resolveGeminiModel(sys?.value ?? row?.geminiModel);
  return {
    active_ai_model: model,
    geminiModel: model,
    updatedBy: sys?.updatedBy ?? row?.updatedBy ?? null,
    updatedAt: sys?.updatedAt
      ? sys.updatedAt.toISOString()
      : row?.updatedAt
      ? row.updatedAt.toISOString()
      : null,
  };
}

export async function setConfiguredGeminiModel(
  model: string,
  adminEmail: string
): Promise<AppSettingsDTO> {
  if (!isSupportedGeminiModel(model)) {
    throw new Error(`Unsupported Gemini model: ${model}`);
  }

  const [savedSys] = await Promise.all([
    prisma.systemSetting.upsert({
      where: { key: SYSTEM_SETTING_MODEL_KEY },
      update: {
        value: model,
        updatedBy: adminEmail,
      },
      create: {
        key: SYSTEM_SETTING_MODEL_KEY,
        value: model,
        updatedBy: adminEmail,
      },
    }),
    prisma.appSettings.upsert({
      where: { id: GLOBAL_SETTINGS_ID },
      update: {
        geminiModel: model,
        updatedBy: adminEmail,
      },
      create: {
        id: GLOBAL_SETTINGS_ID,
        geminiModel: model,
        updatedBy: adminEmail,
      },
    }),
  ]);

  const resolved = resolveGeminiModel(savedSys.value);
  return {
    active_ai_model: resolved,
    geminiModel: resolved,
    updatedBy: savedSys.updatedBy,
    updatedAt: savedSys.updatedAt.toISOString(),
  };
}
