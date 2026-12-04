#!/bin/sh
set -e

echo "Applying Prisma schema/migrations to PostgreSQL..."
if [ -d "prisma/migrations" ] && [ "$(ls -A prisma/migrations 2>/dev/null)" ]; then
  npx prisma migrate deploy
else
  npx prisma db push --skip-generate
fi

echo "Running idempotent database seed..."
npx tsx prisma/seed.ts

echo "Starting Karishya LeadGen Next.js server..."
exec node server.js
