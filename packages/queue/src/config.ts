/**
 * @atoms/queue runtime configuration: the Redis connection string shared by
 * the BullMQ queue (producer in this package, consumer in apps/worker) and
 * the run-events pub/sub channel (design.md D1).
 */

/** Resolves the Redis connection string shared by the BullMQ queue and run-event pub/sub. */
export function resolveRedisUrl(): string {
  return process.env.REDIS_URL?.trim() || "redis://localhost:6379";
}
