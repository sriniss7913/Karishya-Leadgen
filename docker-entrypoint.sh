#!/bin/sh
set -e

echo "Applying Prisma schema/migrations to PostgreSQL..."
MAX_RETRIES=5
RETRY_COUNT=0
until [ $RETRY_COUNT -ge $MAX_RETRIES ]; do
  if [ -d "prisma/migrations" ] && [ "$(ls -A prisma/migrations 2>/dev/null)" ]; then
    npx prisma migrate deploy && break
  else
    npx prisma db push --skip-generate && break
  fi
  RETRY_COUNT=$((RETRY_COUNT + 1))
  echo "Database not ready yet, retrying ($RETRY_COUNT/$MAX_RETRIES) in 3s..."
  sleep 3
done

if [ $RETRY_COUNT -ge $MAX_RETRIES ]; then
  echo "Failed to apply Prisma migrations after $MAX_RETRIES attempts."
  exit 1
fi

echo "Running idempotent database seed..."
npx tsx prisma/seed.ts

echo "Starting Karishya LeadGen Next.js server..."
exec node server.js
