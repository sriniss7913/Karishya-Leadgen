# Karishya LeadGen AI — B2B Job-Lead Discovery & Enrichment Engine

Full-stack B2B recruitment intelligence platform combining **Apify** multi-portal date-filtered job extraction, **Google Gemini** (`@google/genai`) consultancy qualification & pitch generation, **Apollo.io + DNS MX** decision-maker enrichment, and **BullMQ + Redis** asynchronous background workers on PostgreSQL + Prisma ORM.

## Quick Start (Docker Desktop)

1. Copy `.env.example` to `.env` and fill in your API keys (`GEMINI_API_KEY`, `APIFY_API_TOKEN`, `APOLLO_API_KEY`):
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL, Redis, Next.js `app`, and the BullMQ `worker`:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
   ```
3. Open [http://localhost:3001](http://localhost:3001) (mapped from container port `3000` via `docker-compose.local.yml`). The container automatically applies Prisma migrations (`20261204000000_init` + `20261206000000_upgrade_to_production_pipeline`) and runs the idempotent seed script.

## Coolify / Production Deployment

`docker-compose.yml` runs `postgres`, `redis`, `app` (port `3000` with `/api/health` healthcheck), and `worker` (`npx tsx src/workers/leadPipelineWorker.ts`).
1. Point Coolify at the repository using **Docker Compose** build pack.
2. Set `GEMINI_API_KEY`, `APIFY_API_TOKEN`, `APOLLO_API_KEY`, and `NEXT_PUBLIC_APP_URL` (e.g. `https://leads.synvorahrsolutions.tech`) in Coolify's **Environment Variables** tab.
3. Set your `app` service domain port to `3000` and deploy.
