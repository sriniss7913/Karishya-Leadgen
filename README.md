# Karishya LeadGen AI — B2B Job-Lead Discovery & Enrichment Engine (POC)

Full-stack B2B recruitment intelligence platform powered **exclusively** by the official Google Gemini API (`@google/genai` SDK, `gemini-2.5-flash`) with **Google Search Grounding** (`tools: [{ googleSearch: {} }]`) and PostgreSQL + Prisma ORM.

## Quick Start (Docker Desktop)

1. Copy `.env.example` to `.env` and set your `GEMINI_API_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL and the Next.js 15 application:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
   ```
3. Open [http://localhost:3001](http://localhost:3001) (mapped from container port `3000` via `docker-compose.local.yml` to avoid conflicts with local services on `3000`/`5432`). The container automatically applies the Prisma migrations and seeds 3 sample Indian tech/SME hiring leads plus 2 default search campaigns.

## Coolify / Production Deployment

`docker-compose.yml` is configured for Coolify + Traefik out of the box (no hardcoded `container_name` or host `ports` bindings; `app` exposes port `3000` with a `/api/health` healthcheck).
1. Point Coolify at the repository using **Docker Compose** build pack.
2. Set `GEMINI_API_KEY` in Coolify's **Environment Variables** tab.
3. Set your domain's internal port to `3000` in Coolify's `app` service settings and deploy.

## Local Development (Without Docker App Container)

1. Ensure PostgreSQL is running and `.env` has valid `DATABASE_URL` and `GEMINI_API_KEY`.
2. Install dependencies, push schema/run migrations, and seed:
   ```bash
   npm install
   npx prisma generate
   npx prisma migrate dev --name init
   npx prisma db seed
   ```
3. Run the development server:
   ```bash
   npm run dev
   ```
