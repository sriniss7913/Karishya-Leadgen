import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { DEFAULT_GEMINI_MODEL, GEMINI_FLASH_MODELS } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiConfigured = Boolean(
    apiKey && apiKey !== "your-gemini-api-key-here"
  );

  let databaseConnected = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseConnected = true;
  } catch {
    databaseConnected = false;
  }

  return NextResponse.json({
    ok: databaseConnected,
    databaseConnected,
    geminiConfigured,
    model: DEFAULT_GEMINI_MODEL,
    supportedModels: GEMINI_FLASH_MODELS,
  });
}
