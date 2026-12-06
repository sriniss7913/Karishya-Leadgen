import IORedis from "ioredis";

const globalForRedis = globalThis as unknown as {
  karishyaRedisConnection?: IORedis;
};

export function getRedisUrl(): string {
  return process.env.REDIS_URL?.trim() || "redis://localhost:6379";
}

export function getRedisConnection(): IORedis {
  if (!globalForRedis.karishyaRedisConnection) {
    globalForRedis.karishyaRedisConnection = new IORedis(getRedisUrl(), {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
      lazyConnect: true,
    });
  }
  return globalForRedis.karishyaRedisConnection;
}
