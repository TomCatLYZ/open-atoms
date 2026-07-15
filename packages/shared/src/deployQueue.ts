// Shared BullMQ queue wire types for publish/deploy jobs (implement.md M5,
// design.md D5). Mirrors `queue.ts`'s agent-run queue conventions but is kept
// as a separate queue name/job payload rather than folded into the agent-run
// queue: a deploy job is a build, not an LLM-driven agent run, and it needs
// its own status machine (`deployments.status`, not `agent_runs.status`).
// Both `apps/web` (producer) and `apps/worker` (consumer, same process as the
// agent-run worker -- see `apps/worker/src/deployWorker.ts`) depend on this.

/** BullMQ queue name deploy/build jobs are enqueued on. */
export const DEPLOY_QUEUE_NAME = "deployments";

/**
 * Job payload enqueued for each publish. Deliberately minimal, same
 * rationale as `AgentRunJobData`: the worker looks up the full `deployments`/
 * `projects` rows by id, so the database row is always the source of truth
 * for a deployment's state, not the queue job payload.
 */
export type DeployJobData = {
  /** `deployments.id` of the (already-inserted, status="pending") deployment to build. */
  deploymentId: string;
};
