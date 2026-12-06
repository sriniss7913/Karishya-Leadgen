#!/bin/sh
set -e

echo "Applying Prisma schema/migrations to PostgreSQL..."
MAX_RETRIES=10
RETRY_COUNT=0
MIGRATED=0

while [ "$RETRY_COUNT" -lt "$MAX_RETRIES" ]; do
  if [ -d "prisma/migrations" ] && [ "$(ls -A prisma/migrations 2>/dev/null)" ]; then
    if npx prisma migrate deploy; then
      MIGRATED=1
      break
    fi
  else
    if npx prisma db push --skip-generate; then
      MIGRATED=1
      break
    fi
  fi
  RETRY_COUNT=$((RETRY_COUNT + 1))
  echo "Database not ready yet, retrying ($RETRY_COUNT/$MAX_RETRIES) in 3s..."
  sleep 3
done

if [ "$MIGRATED" -ne 1 ]; then
  echo "Failed to apply Prisma migrations after $MAX_RETRIES attempts."
  exit 1
fi

echo "Running idempotent database seed..."
npx tsx prisma/seed.ts

echo "Starting Karishya LeadGen Next.js server..."
exec node server.js
