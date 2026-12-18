import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  DEFAULT_PIPELINE_CONFIG,
  getConfiguredGeminiModel,
  getPipelineConfig,
} from "@/lib/settings";
import { DEFAULT_GEMINI_MODEL, GEMINI_FLASH_MODELS } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(
    apiKey && apiKey !== "your-gemini-api-key-here"
  );
  const apifyEnvConfigured = Boolean(process.env.APIFY_API_TOKEN?.trim());
  const apolloConfigured = Boolean(process.env.APOLLO_API_KEY?.trim());
  const redisConfigured = Boolean(process.env.REDIS_URL?.trim());

  let databaseConnected = false;
  let activeModel = DEFAULT_GEMINI_MODEL;
  let pipelineConfig = DEFAULT_PIPELINE_CONFIG;
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseConnected = true;
    [activeModel, pipelineConfig] = await Promise.all([
      getConfiguredGeminiModel(),
      getPipelineConfig(),
    ]);
  } catch {
    databaseConnected = false;
  }

  return NextResponse.json({
    ok: databaseConnected,
    databaseConnected,
    geminiConfigured,
    apifyConfigured: Boolean(pipelineConfig.apifyConfigured || apifyEnvConfigured),
    apolloConfigured,
    contactOutConfigured: Boolean(pipelineConfig.contactOutConfigured),
    signalHireConfigured: Boolean(pipelineConfig.signalHireConfigured),
    hunterConfigured: Boolean(pipelineConfig.hunterConfigured),
    serperConfigured: Boolean(pipelineConfig.serperConfigured),
    getProspectConfigured: Boolean(pipelineConfig.getProspectConfigured),
    redisConfigured,
    model: activeModel,
    pipelineConfig,
    supportedModels: GEMINI_FLASH_MODELS,
  });
}
