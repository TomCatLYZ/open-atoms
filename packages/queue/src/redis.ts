/**
 * Shared `ioredis` connection factories for the BullMQ queue/worker and the
 * run-events pub/sub publisher/subscriber (design.md D1).
 *
 * Moved here from `apps/worker` (implement.md M4) so `apps/web` -- which
 * needs a subscriber connection for the SSE endpoint -- and `apps/worker` --
 * which needs the BullMQ connection and the event publisher -- can both
 * depend on one lightweight, `bullmq`/`ioredis`-only package instead of
 * `apps/web` depending on the much heavier `apps/worker` (Claude Agent SDK,
 * `@atoms/sandbox`, ...) just to reuse a handful of queue/redis helpers.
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

/**
 * Alias of `createPublisherConnection` for call sites that only ever
 * `.subscribe()` on the connection (e.g. the SSE endpoint, implement.md M4).
 * `ioredis` connections are otherwise identical regardless of role; this
 * separate name only documents each call site's intent -- once a connection
 * calls `.subscribe()`, `ioredis` restricts it to pub/sub commands, so a
 * subscriber must never be the same connection instance used to publish or
 * to run other Redis commands.
 */
export function createSubscriberConnection(): IORedis {
  return new IORedis(resolveRedisUrl());
}
