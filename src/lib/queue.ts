import { Queue } from "bullmq";
import { getRedisConnection } from "@/lib/redis";
import { RunCancelledError, registerRunAbortController } from "@/lib/cancellation";
import { executeSearchRun } from "@/services/pipelineRunner";
import { appendRunLog } from "@/services/runLogger";

function runInlineWithAbort(searchRunId: string, model?: string) {
  setImmediate(() => {
    void (async () => {
      const { controller, cleanup } = await registerRunAbortController(searchRunId);
      try {
        await executeSearchRun(searchRunId, model, controller.signal);
      } catch (runErr) {
        if (!(runErr instanceof RunCancelledError)) {
          console.error("[InProcessFallback] SearchRun failed:", runErr);
        }
      } finally {
        await cleanup();
      }
    })();
  });
}

export const PIPELINE_QUEUE_NAME = "lead-discovery-pipeline";

export interface PipelineJobData {
  searchRunId: string;
  model?: string;
}

const globalForQueue = globalThis as unknown as {
  karishyaQueue?: Queue<PipelineJobData>;
};

export function getPipelineQueue(): Queue<PipelineJobData> {
  if (!globalForQueue.karishyaQueue) {
    globalForQueue.karishyaQueue = new Queue<PipelineJobData>(
      PIPELINE_QUEUE_NAME,
      {
        connection: getRedisConnection(),
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "exponential", delay: 3000 },
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      }
    );
  }
  return globalForQueue.karishyaQueue;
}

/**
 * Enqueues a SearchRun onto BullMQ/Redis; falls back to async in-process execution
 * if Redis is unavailable in local dev.
 */
export async function enqueueSearchRun(
  searchRunId: string,
  model?: string
): Promise<{ queuedVia: "bullmq" | "in_process" }> {
  try {
    const redis = getRedisConnection();
    if (redis.status === "wait") {
      await Promise.race([
        redis.connect(),
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error("Redis connect timeout")), 2500)
        ),
      ]);
    }
    const queue = getPipelineQueue();
    const workers = await queue.getWorkers().catch(() => []);
    if (!workers || workers.length === 0) {
      await appendRunLog(searchRunId, {
        level: "WARN",
        source: "DB_SAVE",
        message:
          "No active BullMQ worker connected to Redis; executing pipeline inline asynchronously.",
      });
      runInlineWithAbort(searchRunId, model);
      return { queuedVia: "in_process" };
    }

    await queue.add("run-discovery", { searchRunId, model }, { jobId: searchRunId });
    await appendRunLog(searchRunId, {
      level: "INFO",
      source: "DB_SAVE",
      message: `Enqueued SearchRun to BullMQ worker (${workers.length} active worker(s)).`,
    });
    return { queuedVia: "bullmq" };
  } catch (err) {
    console.warn(
      "[Queue] Redis/BullMQ unavailable, falling back to async in-process execution:",
      err instanceof Error ? err.message : err
    );
    await appendRunLog(searchRunId, {
      level: "WARN",
      source: "DB_SAVE",
      message: `Redis/BullMQ unavailable (${
        err instanceof Error ? err.message : String(err)
      }); running pipeline inline asynchronously.`,
    });
    runInlineWithAbort(searchRunId, model);
    return { queuedVia: "in_process" };
  }
}
