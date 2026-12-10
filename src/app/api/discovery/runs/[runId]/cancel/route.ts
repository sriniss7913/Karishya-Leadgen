import { NextRequest, NextResponse } from "next/server";
import { SearchRunStatus } from "@prisma/client";
import { guardApprovedUser } from "@/lib/auth";
import { publishCancelSignal } from "@/lib/cancellation";
import { prisma } from "@/lib/prisma";
import { getPipelineQueue } from "@/lib/queue";
import {
  GENERIC_STAGE_LABELS,
  isAdminRole,
  sanitizeSearchRunForUser,
} from "@/lib/runSanitizer";
import { recordActivityLog } from "@/lib/telemetry";
import { appendRunLog } from "@/services/runLogger";

export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ runId: string }>;
};

const TERMINAL_STATUSES = new Set<SearchRunStatus>([
  SearchRunStatus.COMPLETED,
  SearchRunStatus.FAILED,
  SearchRunStatus.CANCELLED,
]);

export async function POST(req: NextRequest, context: RouteContext) {
  const auth = await guardApprovedUser(req);
  if (auth.errorResponse) return auth.errorResponse;

  const { runId } = await context.params;

  try {
    const existing = await prisma.searchRun.findUnique({
      where: { id: runId },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "SearchRun not found." },
        { status: 404 }
      );
    }

    const isOwner = existing.triggeredByUserId === auth.user.id;
    const isAdmin = isAdminRole(auth.user.role);
    if (!isOwner && !isAdmin) {
      return NextResponse.json(
        { error: "You can only cancel your own search runs." },
        { status: 403 }
      );
    }

    if (TERMINAL_STATUSES.has(existing.status)) {
      return NextResponse.json({
        alreadyFinished: true,
        searchRun: sanitizeSearchRunForUser(existing, auth.user.role),
      });
    }

    // 1. Mark SearchRun CANCELLED in PostgreSQL immediately
    const updated = await prisma.searchRun.update({
      where: { id: runId },
      data: {
        status: SearchRunStatus.CANCELLED,
        currentStage: GENERIC_STAGE_LABELS.CANCELLED,
        statusMessage: "Cancelled by user.",
        completedAt: new Date(),
      },
    });

    // 2. Log + publish Redis/in-process AbortSignal + remove waiting BullMQ job if still queued
    await appendRunLog(runId, {
      level: "WARN",
      source: "DB_SAVE",
      message: "[PIPELINE] Run cancelled by user",
      meta: { cancelledBy: auth.user.email },
    });

    await publishCancelSignal(runId);

    try {
      const queue = getPipelineQueue();
      const job = await queue.getJob(runId).catch(() => null);
      if (job) {
        await job.remove().catch(() => undefined);
      }
    } catch {
      // Safe fallback when job is already active or Redis unavailable
    }

    await recordActivityLog({
      userId: auth.user.id,
      action: "SCRAPE_RUN_CANCELLED",
      details: `${auth.user.email} cancelled SearchRun ${runId} (${existing.industryDomain}).`,
      metadata: { searchRunId: runId },
    });

    return NextResponse.json({
      cancelled: true,
      searchRun: sanitizeSearchRunForUser(updated, auth.user.role),
    });
  } catch (err) {
    console.error("POST /api/discovery/runs/[runId]/cancel failed:", err);
    return NextResponse.json(
      { error: "Failed to cancel search run." },
      { status: 500 }
    );
  }
}
