/**
 * Shared `ioredis` connection factories for the BullMQ queue/worker and the
 * run-events pub/sub publisher (design.md D1).
 */
import IORedis from "ioredis";

import { resolveRedisUrl } from "./config";

/**
 * Creates a fresh `ioredis` connection suitable for BullMQ. BullMQ requires
 * `maxRetriesPerRequest: null` on any connection used for its blocking
 * commands (see the `bullmq` "WARNING" it logs otherwise).
 */
export function createBullMqConnection(): IORedis {
  return new IORedis(resolveRedisUrl(), { maxRetriesPerRequest: null });
}

/** Creates a plain `ioredis` connection for publishing run events (not used for BullMQ). */
export function createPublisherConnection(): IORedis {
  return new IORedis(resolveRedisUrl());
}
