import { UnrecoverableError, Worker } from "bullmq";
import { getRedisConnection } from "@/lib/redis";
import {
  PIPELINE_QUEUE_NAME,
  getPipelineQueue,
  type PipelineJobData,
} from "@/lib/queue";
import { RunCancelledError, registerRunAbortController } from "@/lib/cancellation";
import { recordAppLog } from "@/lib/telemetry";
import { createR2Snapshot } from "@/services/backupService";
import { executeSearchRun } from "@/services/pipelineRunner";
import { appendRunLog } from "@/services/runLogger";

console.log("[Worker] Starting Karishya BullMQ Lead Pipeline Worker...");

const connection = getRedisConnection();

const worker = new Worker<PipelineJobData>(
  PIPELINE_QUEUE_NAME,
  async (job) => {
    if (job.name === "daily-r2-db-snapshot") {
      console.log("[Worker] Running scheduled 24h R2 database snapshot...");
      await createR2Snapshot("scheduled");
      console.log("[Worker] Completed scheduled 24h R2 database snapshot.");
      return;
    }

    console.log(
      `[Worker] Processing SearchRun ${job.data.searchRunId} (job ${job.id})...`
    );
    const { controller, cleanup } = await registerRunAbortController(
      job.data.searchRunId
    );
    try {
      await executeSearchRun(
        job.data.searchRunId,
        job.data.model,
        controller.signal
      );
      console.log(`[Worker] Completed SearchRun ${job.data.searchRunId}.`);
    } catch (err) {
      if (err instanceof RunCancelledError || controller.signal.aborted) {
        throw new UnrecoverableError("Cancelled by user");
      }
      throw err;
    } finally {
      await cleanup();
    }
  },
  {
    connection,
    concurrency: 2,
  }
);

worker.on("failed", (job, err) => {
  const msg = err instanceof Error ? err.message : String(err);
  const isCancelled =
    msg === "Cancelled by user" || err instanceof RunCancelledError;
  if (isCancelled) {
    console.log(`[Worker] SearchRun ${job?.data?.searchRunId ?? job?.id} cancelled.`);
    return;
  }
  if (job?.data?.searchRunId) {
    void appendRunLog(job.data.searchRunId, {
      level: "ERROR",
      source: "DB_SAVE",
      message: `BullMQ worker job ${job.id ?? "unknown"} failed: ${msg}`,
      meta: { jobId: job.id },
    });
  }
  void recordAppLog({
    level: "ERROR",
    source: "worker",
    message: `BullMQ job ${job?.id ?? "unknown"} failed: ${msg}`,
    metadata: {
      searchRunId: job?.data?.searchRunId,
      stack: err instanceof Error ? err.stack : undefined,
    },
  });
});

void getPipelineQueue()
  .upsertJobScheduler(
    "daily-r2-db-snapshot",
    { every: 24 * 60 * 60 * 1000 },
    {
      name: "daily-r2-db-snapshot",
      data: { searchRunId: "daily-r2-db-snapshot" },
    }
  )
  .then(() => {
    console.log(
      "[Worker] Registered 24h repeatable R2 DB snapshot job (daily-r2-db-snapshot)."
    );
  })
  .catch((err) => {
    console.warn("[Worker] Failed to register daily R2 DB snapshot job:", err);
  });

const shutdown = async () => {
  console.log("[Worker] Shutting down gracefully...");
  await worker.close();
  await connection.quit();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
