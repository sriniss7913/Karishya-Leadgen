import { NextRequest, NextResponse } from "next/server";
import {
  GeminiAgentError,
  runDiscoveryAndEnrichmentPipeline,
  type DiscoveryProgressEvent,
} from "@/services/geminiLeadAgent";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

interface DiscoverBody {
  targetRoles?: string[];
  locations?: string[];
  portals?: string[];
  excludeConsultancies?: boolean;
  model?: string;
}

export async function POST(req: NextRequest) {
  let body: DiscoverBody;
  try {
    body = (await req.json()) as DiscoverBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const targetRoles = Array.isArray(body.targetRoles)
    ? body.targetRoles.map((r) => String(r).trim()).filter(Boolean)
    : [];
  const locations = Array.isArray(body.locations)
    ? body.locations.map((l) => String(l).trim()).filter(Boolean)
    : [];
  const portals = Array.isArray(body.portals)
    ? body.portals.map((p) => String(p).trim()).filter(Boolean)
    : ["LinkedIn", "Naukri", "Shine", "Indeed"];
  const excludeConsultancies =
    body.excludeConsultancies !== undefined ? Boolean(body.excludeConsultancies) : true;
  const model = typeof body.model === "string" ? body.model.trim() : undefined;

  if (targetRoles.length === 0 || locations.length === 0 || portals.length === 0) {
    return NextResponse.json(
      {
        error:
          "Please provide at least one target role, one location, and one job portal.",
      },
      { status: 400 }
    );
  }

  const wantsStream =
    req.headers.get("accept")?.includes("text/event-stream") ||
    req.nextUrl.searchParams.get("stream") === "true";

  if (!wantsStream) {
    try {
      const result = await runDiscoveryAndEnrichmentPipeline({
        targetRoles,
        locations,
        portals,
        excludeConsultancies,
        model,
      });
      return NextResponse.json(result);
    } catch (err) {
      if (err instanceof GeminiAgentError) {
        return NextResponse.json(
          { error: err.message, code: err.code },
          { status: err.statusCode }
        );
      }
      return NextResponse.json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Unexpected error during discovery.",
        },
        { status: 500 }
      );
    }
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (eventName: string, payload: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
        );
      };

      try {
        const result = await runDiscoveryAndEnrichmentPipeline({
          targetRoles,
          locations,
          portals,
          excludeConsultancies,
          model,
          onProgress: (progress: DiscoveryProgressEvent) => {
            sendEvent("progress", progress);
          },
        });
        sendEvent("done", result);
      } catch (err) {
        const code = err instanceof GeminiAgentError ? err.code : "API_ERROR";
        const message =
          err instanceof Error ? err.message : "Unexpected discovery failure.";
        sendEvent("error", { code, error: message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
