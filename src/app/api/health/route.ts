import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getConfiguredGeminiModel } from "@/lib/settings";
import { DEFAULT_GEMINI_MODEL, GEMINI_FLASH_MODELS } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(
    apiKey && apiKey !== "your-gemini-api-key-here"
  );
  const apifyConfigured = Boolean(process.env.APIFY_API_TOKEN?.trim());
  const apolloConfigured = Boolean(process.env.APOLLO_API_KEY?.trim());
  const redisConfigured = Boolean(process.env.REDIS_URL?.trim());

  let databaseConnected = false;
  let activeModel = DEFAULT_GEMINI_MODEL;
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseConnected = true;
    activeModel = await getConfiguredGeminiModel();
  } catch {
    databaseConnected = false;
  }

  return NextResponse.json({
    ok: databaseConnected,
    databaseConnected,
    geminiConfigured,
    apifyConfigured,
    apolloConfigured,
    redisConfigured,
    model: activeModel,
    supportedModels: GEMINI_FLASH_MODELS,
  });
}
