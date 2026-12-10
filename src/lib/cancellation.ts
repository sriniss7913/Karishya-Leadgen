import type IORedis from "ioredis";
import { SearchRunStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getRedisConnection } from "@/lib/redis";

export class RunCancelledError extends Error {
  constructor(message = "Cancelled by user") {
    super(message);
    this.name = "RunCancelledError";
  }
}

const globalForCancel = globalThis as unknown as {
  karishyaRunAbortControllers?: Map<string, AbortController>;
};

function getAbortMap(): Map<string, AbortController> {
  if (!globalForCancel.karishyaRunAbortControllers) {
    globalForCancel.karishyaRunAbortControllers = new Map();
  }
  return globalForCancel.karishyaRunAbortControllers;
}

function cancelChannel(runId: string): string {
  return `karishya:cancel:${runId}`;
}

function cancelFlagKey(runId: string): string {
  return `karishya:cancelled:${runId}`;
}

/**
 * Registers an in-process AbortController for a SearchRun and (if Redis is reachable)
 * subscribes to pub/sub cancellation broadcasts from the API server.
 */
export async function registerRunAbortController(runId: string): Promise<{
  controller: AbortController;
  cleanup: () => Promise<void>;
}> {
  const controller = new AbortController();
  getAbortMap().set(runId, controller);

  let subscriber: IORedis | null = null;
  try {
    const baseRedis = getRedisConnection();
    if (baseRedis.status === "wait") {
      await Promise.race([
        baseRedis.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Redis connect timeout")), 1500)
        ),
      ]);
    }
    const existingFlag = await baseRedis.get(cancelFlagKey(runId)).catch(() => null);
    if (existingFlag === "1") {
      controller.abort(new RunCancelledError("Cancelled by user"));
    } else {
      subscriber = baseRedis.duplicate();
      await subscriber.connect().catch(() => undefined);
      subscriber.on("message", (channel) => {
        if (channel === cancelChannel(runId)) {
          controller.abort(new RunCancelledError("Cancelled by user"));
        }
      });
      await subscriber.subscribe(cancelChannel(runId)).catch(() => undefined);
    }
  } catch {
    // Redis optional in local dev; Prisma DB status + local AbortController still work
  }

  const cleanup = async () => {
    getAbortMap().delete(runId);
    if (subscriber) {
      await subscriber.unsubscribe(cancelChannel(runId)).catch(() => undefined);
      await subscriber.quit().catch(() => undefined);
      subscriber = null;
    }
  };

  return { controller, cleanup };
}

/**
 * Triggers immediate cancellation locally and broadcasts to BullMQ workers via Redis.
 */
export async function publishCancelSignal(runId: string): Promise<void> {
  const localCtrl = getAbortMap().get(runId);
  if (localCtrl && !localCtrl.signal.aborted) {
    localCtrl.abort(new RunCancelledError("Cancelled by user"));
  }

  try {
    const redis = getRedisConnection();
    if (redis.status === "wait") {
      await Promise.race([
        redis.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Redis connect timeout")), 1500)
        ),
      ]);
    }
    await redis.set(cancelFlagKey(runId), "1", "EX", 3600);
    await redis.publish(cancelChannel(runId), "CANCEL");
  } catch {
    // Fallback to DB status polling if Redis is unavailable
  }
}

/**
 * Cooperative cancellation check called at the start of every pipeline stage and loop iteration.
 * Throws RunCancelledError immediately if aborted or marked CANCELLED in PostgreSQL.
 */
export async function throwIfRunCancelled(
  runId: string,
  signal?: AbortSignal
): Promise<void> {
  if (signal?.aborted) {
    throw new RunCancelledError("Cancelled by user");
  }

  try {
    const redis = getRedisConnection();
    if (redis.status === "ready") {
      const flagged = await redis.get(cancelFlagKey(runId)).catch(() => null);
      if (flagged === "1") {
        throw new RunCancelledError("Cancelled by user");
      }
    }
  } catch (err) {
    if (err instanceof RunCancelledError) throw err;
  }

  const row = await prisma.searchRun.findUnique({
    where: { id: runId },
    select: { status: true },
  });
  if (row?.status === SearchRunStatus.CANCELLED) {
    throw new RunCancelledError("Cancelled by user");
  }
}
