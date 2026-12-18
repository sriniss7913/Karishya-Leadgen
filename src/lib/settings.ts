import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_GEMINI_MODEL,
  isSupportedGeminiModel,
  resolveGeminiModel,
  type GeminiFlashModelId,
} from "@/lib/utils";

const SYSTEM_SETTING_MODEL_KEY = "active_ai_model";
const GLOBAL_SETTINGS_ID = "global";

export interface PerActorRawLimitMap {
  linkedin: number;
  naukri: number;
  indeed: number;
  shine: number;
  linkedinProfileEnricher: number;
}

export interface PipelineConfigDTO {
  targetLeadsPerRun: number;
  targetLeadsPerPortal: number;
  perActorRawLimit: PerActorRawLimitMap;
  enableGoogleMapsPhoneFallback: boolean;
  googleMapsMaxLookupsPerRun: number;
  enableHarvestDecisionMakerFallback: boolean;
  harvestMaxCompaniesPerRun: number;
  apifyConfigured?: boolean;
  contactOutConfigured?: boolean;
  signalHireConfigured?: boolean;
  hunterConfigured?: boolean;
  serperConfigured?: boolean;
  getProspectConfigured?: boolean;
  apifyApiToken?: string;
  contactOutApiKey?: string;
  signalHireApiKey?: string;
  hunterApiKey?: string;
  serperApiKey?: string;
  getProspectApiKey?: string;
  updatedBy: string | null;
  updatedAt: string | null;
}

export const DEFAULT_PIPELINE_CONFIG: PipelineConfigDTO = {
  targetLeadsPerRun: 40,
  targetLeadsPerPortal: 10,
  perActorRawLimit: {
    linkedin: 30,
    naukri: 30,
    indeed: 30,
    shine: 30,
    linkedinProfileEnricher: 10,
  },
  enableGoogleMapsPhoneFallback: true,
  googleMapsMaxLookupsPerRun: 15,
  enableHarvestDecisionMakerFallback: true,
  harvestMaxCompaniesPerRun: 10,
  apifyConfigured: false,
  contactOutConfigured: false,
  signalHireConfigured: false,
  hunterConfigured: false,
  serperConfigured: false,
  getProspectConfigured: false,
  updatedBy: null,
  updatedAt: null,
};

function clampPositiveInt(val: unknown, fallback: number, max = 500): number {
  const num =
    typeof val === "number"
      ? val
      : typeof val === "string"
      ? Number.parseInt(val, 10)
      : Number.NaN;
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(Math.round(num), max);
}

function normalizePerActorLimit(raw: unknown): PerActorRawLimitMap {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    linkedin: clampPositiveInt(
      obj.linkedin,
      DEFAULT_PIPELINE_CONFIG.perActorRawLimit.linkedin
    ),
    naukri: clampPositiveInt(
      obj.naukri,
      DEFAULT_PIPELINE_CONFIG.perActorRawLimit.naukri
    ),
    indeed: clampPositiveInt(
      obj.indeed,
      DEFAULT_PIPELINE_CONFIG.perActorRawLimit.indeed
    ),
    shine: clampPositiveInt(
      obj.shine,
      DEFAULT_PIPELINE_CONFIG.perActorRawLimit.shine
    ),
    linkedinProfileEnricher: clampPositiveInt(
      obj.linkedinProfileEnricher,
      DEFAULT_PIPELINE_CONFIG.perActorRawLimit.linkedinProfileEnricher,
      100
    ),
  };
}

export async function getPipelineConfig(): Promise<PipelineConfigDTO> {
  try {
    const row = await prisma.pipelineConfig.findUnique({
      where: { id: GLOBAL_SETTINGS_ID },
    });
    if (!row) {
      return {
        ...DEFAULT_PIPELINE_CONFIG,
        perActorRawLimit: { ...DEFAULT_PIPELINE_CONFIG.perActorRawLimit },
        apifyConfigured: Boolean(process.env.APIFY_API_TOKEN?.trim()),
        contactOutConfigured: Boolean(process.env.CONTACTOUT_API_KEY?.trim()),
        signalHireConfigured: Boolean(process.env.SIGNALHIRE_API_KEY?.trim()),
        hunterConfigured: Boolean(process.env.HUNTER_API_KEY?.trim()),
        serperConfigured: Boolean(process.env.SERPER_API_KEY?.trim()),
        getProspectConfigured: Boolean(process.env.GETPROSPECT_API_KEY?.trim()),
      };
    }
    const apifyToken =
      row.apifyApiToken?.trim() || process.env.APIFY_API_TOKEN?.trim() || "";
    const contactOutKey =
      row.contactOutApiKey?.trim() || process.env.CONTACTOUT_API_KEY?.trim() || "";
    const signalHireKey =
      row.signalHireApiKey?.trim() || process.env.SIGNALHIRE_API_KEY?.trim() || "";
    const hunterKey =
      row.hunterApiKey?.trim() || process.env.HUNTER_API_KEY?.trim() || "";
    const serperKey =
      row.serperApiKey?.trim() || process.env.SERPER_API_KEY?.trim() || "";
    const getProspectKey =
      row.getProspectApiKey?.trim() || process.env.GETPROSPECT_API_KEY?.trim() || "";
    return {
      targetLeadsPerRun: clampPositiveInt(
        row.targetLeadsPerRun,
        DEFAULT_PIPELINE_CONFIG.targetLeadsPerRun
      ),
      targetLeadsPerPortal: clampPositiveInt(
        row.targetLeadsPerPortal,
        DEFAULT_PIPELINE_CONFIG.targetLeadsPerPortal
      ),
      perActorRawLimit: normalizePerActorLimit(row.perActorRawLimit),
      enableGoogleMapsPhoneFallback:
        typeof row.enableGoogleMapsPhoneFallback === "boolean"
          ? row.enableGoogleMapsPhoneFallback
          : DEFAULT_PIPELINE_CONFIG.enableGoogleMapsPhoneFallback,
      googleMapsMaxLookupsPerRun: clampPositiveInt(
        row.googleMapsMaxLookupsPerRun,
        DEFAULT_PIPELINE_CONFIG.googleMapsMaxLookupsPerRun,
        100
      ),
      enableHarvestDecisionMakerFallback:
        typeof row.enableHarvestDecisionMakerFallback === "boolean"
          ? row.enableHarvestDecisionMakerFallback
          : DEFAULT_PIPELINE_CONFIG.enableHarvestDecisionMakerFallback,
      harvestMaxCompaniesPerRun: clampPositiveInt(
        row.harvestMaxCompaniesPerRun,
        DEFAULT_PIPELINE_CONFIG.harvestMaxCompaniesPerRun,
        100
      ),
      apifyConfigured: Boolean(apifyToken),
      contactOutConfigured: Boolean(contactOutKey),
      signalHireConfigured: Boolean(signalHireKey),
      hunterConfigured: Boolean(hunterKey),
      serperConfigured: Boolean(serperKey),
      getProspectConfigured: Boolean(getProspectKey),
      updatedBy: row.updatedBy ?? null,
      updatedAt: row.updatedAt ? row.updatedAt.toISOString() : null,
    };
  } catch {
    return {
      ...DEFAULT_PIPELINE_CONFIG,
      perActorRawLimit: { ...DEFAULT_PIPELINE_CONFIG.perActorRawLimit },
      apifyConfigured: Boolean(process.env.APIFY_API_TOKEN?.trim()),
      contactOutConfigured: Boolean(process.env.CONTACTOUT_API_KEY?.trim()),
      signalHireConfigured: Boolean(process.env.SIGNALHIRE_API_KEY?.trim()),
      hunterConfigured: Boolean(process.env.HUNTER_API_KEY?.trim()),
      serperConfigured: Boolean(process.env.SERPER_API_KEY?.trim()),
      getProspectConfigured: Boolean(process.env.GETPROSPECT_API_KEY?.trim()),
    };
  }
}

export async function getProviderApiKeys(): Promise<{
  apifyApiToken: string;
  contactOutApiKey: string;
  signalHireApiKey: string;
  hunterApiKey: string;
  serperApiKey: string;
  getProspectApiKey: string;
}> {
  try {
    const row = await prisma.pipelineConfig.findUnique({
      where: { id: GLOBAL_SETTINGS_ID },
      select: {
        apifyApiToken: true,
        contactOutApiKey: true,
        signalHireApiKey: true,
        hunterApiKey: true,
        serperApiKey: true,
        getProspectApiKey: true,
      },
    });
    return {
      apifyApiToken:
        row?.apifyApiToken?.trim() ||
        process.env.APIFY_API_TOKEN?.trim() ||
        "",
      contactOutApiKey:
        row?.contactOutApiKey?.trim() ||
        process.env.CONTACTOUT_API_KEY?.trim() ||
        "",
      signalHireApiKey:
        row?.signalHireApiKey?.trim() ||
        process.env.SIGNALHIRE_API_KEY?.trim() ||
        "",
      hunterApiKey:
        row?.hunterApiKey?.trim() ||
        process.env.HUNTER_API_KEY?.trim() ||
        "",
      serperApiKey:
        row?.serperApiKey?.trim() ||
        process.env.SERPER_API_KEY?.trim() ||
        "",
      getProspectApiKey:
        row?.getProspectApiKey?.trim() ||
        process.env.GETPROSPECT_API_KEY?.trim() ||
        "",
    };
  } catch {
    return {
      apifyApiToken: process.env.APIFY_API_TOKEN?.trim() || "",
      contactOutApiKey: process.env.CONTACTOUT_API_KEY?.trim() || "",
      signalHireApiKey: process.env.SIGNALHIRE_API_KEY?.trim() || "",
      hunterApiKey: process.env.HUNTER_API_KEY?.trim() || "",
      serperApiKey: process.env.SERPER_API_KEY?.trim() || "",
      getProspectApiKey: process.env.GETPROSPECT_API_KEY?.trim() || "",
    };
  }
}

export async function updatePipelineConfig(
  input: {
    targetLeadsPerRun?: unknown;
    targetLeadsPerPortal?: unknown;
    perActorRawLimit?: Partial<PerActorRawLimitMap>;
    enableGoogleMapsPhoneFallback?: unknown;
    googleMapsMaxLookupsPerRun?: unknown;
    enableHarvestDecisionMakerFallback?: unknown;
    harvestMaxCompaniesPerRun?: unknown;
    apifyApiToken?: unknown;
    contactOutApiKey?: unknown;
    signalHireApiKey?: unknown;
    hunterApiKey?: unknown;
    serperApiKey?: unknown;
    getProspectApiKey?: unknown;
  },
  adminEmail: string
): Promise<PipelineConfigDTO> {
  const current = await getPipelineConfig();
  const existingKeys = await getProviderApiKeys();
  const nextTargetLeadsPerRun = clampPositiveInt(
    input.targetLeadsPerRun,
    current.targetLeadsPerRun
  );
  const nextTargetLeadsPerPortal = clampPositiveInt(
    input.targetLeadsPerPortal,
    current.targetLeadsPerPortal
  );
  const nextActorLimits = normalizePerActorLimit({
    ...current.perActorRawLimit,
    ...(input.perActorRawLimit ?? {}),
  });
  const nextEnableMaps =
    typeof input.enableGoogleMapsPhoneFallback === "boolean"
      ? input.enableGoogleMapsPhoneFallback
      : current.enableGoogleMapsPhoneFallback;
  const nextMapsMax = clampPositiveInt(
    input.googleMapsMaxLookupsPerRun,
    current.googleMapsMaxLookupsPerRun,
    100
  );
  const nextEnableHarvest =
    typeof input.enableHarvestDecisionMakerFallback === "boolean"
      ? input.enableHarvestDecisionMakerFallback
      : current.enableHarvestDecisionMakerFallback;
  const nextHarvestMax = clampPositiveInt(
    input.harvestMaxCompaniesPerRun,
    current.harvestMaxCompaniesPerRun,
    100
  );

  const nextApifyToken =
    typeof input.apifyApiToken === "string" && input.apifyApiToken.trim()
      ? input.apifyApiToken.trim()
      : existingKeys.apifyApiToken;
  const nextContactOutKey =
    typeof input.contactOutApiKey === "string" && input.contactOutApiKey.trim()
      ? input.contactOutApiKey.trim()
      : existingKeys.contactOutApiKey;
  const nextSignalHireKey =
    typeof input.signalHireApiKey === "string" && input.signalHireApiKey.trim()
      ? input.signalHireApiKey.trim()
      : existingKeys.signalHireApiKey;
  const nextHunterKey =
    typeof input.hunterApiKey === "string" && input.hunterApiKey.trim()
      ? input.hunterApiKey.trim()
      : existingKeys.hunterApiKey;
  const nextSerperKey =
    typeof input.serperApiKey === "string" && input.serperApiKey.trim()
      ? input.serperApiKey.trim()
      : existingKeys.serperApiKey;
  const nextGetProspectKey =
    typeof input.getProspectApiKey === "string" && input.getProspectApiKey.trim()
      ? input.getProspectApiKey.trim()
      : existingKeys.getProspectApiKey;

  const saved = await prisma.pipelineConfig.upsert({
    where: { id: GLOBAL_SETTINGS_ID },
    update: {
      targetLeadsPerRun: nextTargetLeadsPerRun,
      targetLeadsPerPortal: nextTargetLeadsPerPortal,
      perActorRawLimit: nextActorLimits as unknown as Prisma.InputJsonValue,
      enableGoogleMapsPhoneFallback: nextEnableMaps,
      googleMapsMaxLookupsPerRun: nextMapsMax,
      enableHarvestDecisionMakerFallback: nextEnableHarvest,
      harvestMaxCompaniesPerRun: nextHarvestMax,
      ...(typeof input.apifyApiToken === "string" && input.apifyApiToken.trim()
        ? { apifyApiToken: input.apifyApiToken.trim() }
        : {}),
      ...(typeof input.contactOutApiKey === "string" &&
      input.contactOutApiKey.trim()
        ? { contactOutApiKey: input.contactOutApiKey.trim() }
        : {}),
      ...(typeof input.signalHireApiKey === "string" &&
      input.signalHireApiKey.trim()
        ? { signalHireApiKey: input.signalHireApiKey.trim() }
        : {}),
      ...(typeof input.hunterApiKey === "string" && input.hunterApiKey.trim()
        ? { hunterApiKey: input.hunterApiKey.trim() }
        : {}),
      ...(typeof input.serperApiKey === "string" && input.serperApiKey.trim()
        ? { serperApiKey: input.serperApiKey.trim() }
        : {}),
      ...(typeof input.getProspectApiKey === "string" &&
      input.getProspectApiKey.trim()
        ? { getProspectApiKey: input.getProspectApiKey.trim() }
        : {}),
      updatedBy: adminEmail,
    },
    create: {
      id: GLOBAL_SETTINGS_ID,
      targetLeadsPerRun: nextTargetLeadsPerRun,
      targetLeadsPerPortal: nextTargetLeadsPerPortal,
      perActorRawLimit: nextActorLimits as unknown as Prisma.InputJsonValue,
      enableGoogleMapsPhoneFallback: nextEnableMaps,
      googleMapsMaxLookupsPerRun: nextMapsMax,
      enableHarvestDecisionMakerFallback: nextEnableHarvest,
      harvestMaxCompaniesPerRun: nextHarvestMax,
      apifyApiToken: nextApifyToken || null,
      contactOutApiKey: nextContactOutKey,
      signalHireApiKey: nextSignalHireKey,
      hunterApiKey: nextHunterKey,
      serperApiKey: nextSerperKey || null,
      getProspectApiKey: nextGetProspectKey || null,
      updatedBy: adminEmail,
    },
  });

  return {
    targetLeadsPerRun: saved.targetLeadsPerRun,
    targetLeadsPerPortal: saved.targetLeadsPerPortal,
    perActorRawLimit: normalizePerActorLimit(saved.perActorRawLimit),
    enableGoogleMapsPhoneFallback: saved.enableGoogleMapsPhoneFallback,
    googleMapsMaxLookupsPerRun: saved.googleMapsMaxLookupsPerRun,
    enableHarvestDecisionMakerFallback: saved.enableHarvestDecisionMakerFallback,
    harvestMaxCompaniesPerRun: saved.harvestMaxCompaniesPerRun,
    apifyConfigured: Boolean(
      saved.apifyApiToken?.trim() || process.env.APIFY_API_TOKEN?.trim()
    ),
    contactOutConfigured: Boolean(
      saved.contactOutApiKey?.trim() || process.env.CONTACTOUT_API_KEY?.trim()
    ),
    signalHireConfigured: Boolean(
      saved.signalHireApiKey?.trim() || process.env.SIGNALHIRE_API_KEY?.trim()
    ),
    hunterConfigured: Boolean(
      saved.hunterApiKey?.trim() || process.env.HUNTER_API_KEY?.trim()
    ),
    serperConfigured: Boolean(
      saved.serperApiKey?.trim() || process.env.SERPER_API_KEY?.trim()
    ),
    getProspectConfigured: Boolean(
      saved.getProspectApiKey?.trim() || process.env.GETPROSPECT_API_KEY?.trim()
    ),
    updatedBy: saved.updatedBy,
    updatedAt: saved.updatedAt.toISOString(),
  };
}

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
