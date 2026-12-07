import { prisma } from "@/lib/prisma";
import {
  DEFAULT_GEMINI_MODEL,
  isSupportedGeminiModel,
  resolveGeminiModel,
  type GeminiFlashModelId,
} from "@/lib/utils";

const GLOBAL_SETTINGS_ID = "global";

export interface AppSettingsDTO {
  geminiModel: GeminiFlashModelId;
  updatedBy: string | null;
  updatedAt: string | null;
}

export async function getConfiguredGeminiModel(): Promise<GeminiFlashModelId> {
  try {
    const row = await prisma.appSettings.findUnique({
      where: { id: GLOBAL_SETTINGS_ID },
    });
    return resolveGeminiModel(row?.geminiModel);
  } catch {
    return DEFAULT_GEMINI_MODEL;
  }
}

export async function getAppSettings(): Promise<AppSettingsDTO> {
  const row = await prisma.appSettings.findUnique({
    where: { id: GLOBAL_SETTINGS_ID },
  });
  return {
    geminiModel: resolveGeminiModel(row?.geminiModel),
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ? row.updatedAt.toISOString() : null,
  };
}

export async function setConfiguredGeminiModel(
  model: string,
  adminEmail: string
): Promise<AppSettingsDTO> {
  if (!isSupportedGeminiModel(model)) {
    throw new Error(`Unsupported Gemini model: ${model}`);
  }

  const saved = await prisma.appSettings.upsert({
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
  });

  return {
    geminiModel: resolveGeminiModel(saved.geminiModel),
    updatedBy: saved.updatedBy,
    updatedAt: saved.updatedAt.toISOString(),
  };
}
