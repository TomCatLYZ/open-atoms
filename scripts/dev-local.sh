#!/usr/bin/env bash
# One-command local dev stack: checks/starts Redis, applies pending Drizzle
# migrations, then runs apps/web and apps/worker together so you can open a
# browser and try the product by hand (register, chat, preview, publish).
#
# Ctrl-C stops both. Logs are prefixed [web] / [worker] so they're easy to
# tell apart in one terminal.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ ! -f .env ]; then
  echo "Missing .env at repo root -- copy .env.example to .env and fill in real values first." >&2
  exit 1
fi

# --- Redis: start it if it isn't already answering on the configured URL ---
REDIS_URL="$(grep -E '^REDIS_URL=' .env | cut -d= -f2- || true)"
REDIS_URL="${REDIS_URL:-redis://localhost:6379}"
REDIS_HOST="$(echo "$REDIS_URL" | sed -E 's#redis://([^:/]+).*#\1#')"
REDIS_PORT="$(echo "$REDIS_URL" | sed -E 's#redis://[^:]+:([0-9]+).*#\1#')"

if redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" ping >/dev/null 2>&1; then
  echo "[dev-local] Redis already running at $REDIS_URL"
else
  if ! command -v redis-server >/dev/null 2>&1; then
    echo "[dev-local] Redis is not running and redis-server isn't installed." >&2
    echo "[dev-local] Install Redis, or point REDIS_URL in .env at one you already have." >&2
    exit 1
  fi
  echo "[dev-local] Starting local Redis on port $REDIS_PORT (daemonized)..."
  redis-server --port "$REDIS_PORT" --daemonize yes
  for _ in $(seq 1 10); do
    redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" ping >/dev/null 2>&1 && break
    sleep 0.5
  done
  redis-cli -h "$REDIS_HOST" -p "$REDIS_PORT" ping >/dev/null 2>&1 || {
    echo "[dev-local] Redis didn't come up in time." >&2
    exit 1
  }
  echo "[dev-local] Redis started."
fi

# --- Apply any pending migrations (safe/idempotent -- see packages/db) ---
echo "[dev-local] Applying database migrations..."
pnpm --filter @atoms/db migrate

# --- Run web + worker together, prefixed, both killed on Ctrl-C ---
CLEANED_UP=0
cleanup() {
  [ "$CLEANED_UP" = 1 ] && return
  CLEANED_UP=1
  echo ""
  echo "[dev-local] Stopping..."
  jobs -p | xargs -r kill 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "[dev-local] Starting apps/web and apps/worker. Ctrl-C to stop both."
echo "[dev-local] Once you see \"Ready\" below, open http://localhost:3000"
echo ""

( pnpm --filter @atoms/web dev 2>&1 | sed -u 's/^/[web]    /' ) &
( pnpm --filter @atoms/worker dev 2>&1 | sed -u 's/^/[worker] /' ) &

wait
