import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["@prisma/client", "node-cron", "bullmq", "ioredis", "apify-client"],
};

export default nextConfig;
