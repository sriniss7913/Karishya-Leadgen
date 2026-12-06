import { Worker } from "bullmq";
import { getRedisConnection } from "@/lib/redis";
import { PIPELINE_QUEUE_NAME, type PipelineJobData } from "@/lib/queue";
import { executeSearchRun } from "@/services/pipelineRunner";

console.log("[Worker] Starting Karishya BullMQ Lead Pipeline Worker...");

const connection = getRedisConnection();

const worker = new Worker<PipelineJobData>(
  PIPELINE_QUEUE_NAME,
  async (job) => {
    console.log(
      `[Worker] Processing SearchRun ${job.data.searchRunId} (job ${job.id})...`
    );
    await executeSearchRun(job.data.searchRunId, job.data.model);
    console.log(`[Worker] Completed SearchRun ${job.data.searchRunId}.`);
  },
  {
    connection,
    concurrency: 2,
  }
);

worker.on("failed", (job, err) => {
  console.error(
    `[Worker] Job ${job?.id ?? "unknown"} failed:`,
    err instanceof Error ? err.message : err
  );
});

const shutdown = async () => {
  console.log("[Worker] Shutting down gracefully...");
  await worker.close();
  await connection.quit();
  process.exit(0);
};

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
