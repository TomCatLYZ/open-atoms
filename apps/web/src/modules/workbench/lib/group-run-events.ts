import type { RunEventMessage } from "@atoms/shared";

/**
 * A single row in the collapsible step timeline (design.md §3,
 * implement.md M2). Produced by grouping a run's flat `run_events` stream:
 *
 * - Each `thought` event becomes its own step.
 * - A `tool_use` event becomes a step immediately (`result: undefined`,
 *   i.e. "in progress"); the matching `tool_result` event (if/when it
 *   arrives) fills in `result` on that same step rather than creating a
 *   new one.
 * - Each `error` event becomes its own step.
 * - `done` events do not produce a step -- they only describe the overall
 *   run's terminal status, which the caller (`RunStepTimeline`) surfaces
 *   via its own `status` prop, not as a timeline entry.
 */
export type RunStep =
  | { kind: "thought"; seq: number; text: string; thinking: boolean }
  | {
      kind: "tool";
      seq: number;
      name: string;
      input: Record<string, unknown>;
      result: { isError: boolean; summary: string } | undefined;
    }
  | { kind: "error"; seq: number; message: string; stderr?: string };

/**
 * Groups a run's flat, `seq`-ordered `RunEventMessage[]` into `RunStep[]`
 * for display (design.md §3).
 *
 * `tool_use` / `tool_result` pairing is FIFO: the `payload` shapes for
 * both event types (see prd.md "Confirmed Technical Facts") carry no
 * shared call id, so the only way to associate a result with its call is
 * pairing order. This is safe because `apps/worker/src/processRun.ts`'s
 * `onToolCall` callback (passed into `buildSandboxMcpServer`) always
 * awaits `recorder.record("tool_use", ...)` and then awaits
 * `recorder.record("tool_result", ...)` for the *same* call before the
 * agent SDK's tool loop can dispatch another tool call -- i.e. a run never
 * has more than one in-flight (unpaired) `tool_use` at a time, so a simple
 * "oldest unpaired tool step" queue is a correct pairing strategy (not
 * merely a same-name bucket, which would be needed if calls could overlap).
 *
 * Input is assumed to already be in ascending `seq` order (as returned by
 * `getRunEvents` / the SSE stream's append order); this function does not
 * re-sort defensively so callers get an obvious contract to rely on.
 */
export function groupRunEvents(events: RunEventMessage[]): RunStep[] {
  const steps: RunStep[] = [];
  // FIFO queue of tool steps (by index into `steps`) still awaiting their
  // `tool_result`, oldest first.
  const pendingToolStepIndexes: number[] = [];

  for (const event of events) {
    switch (event.type) {
      case "thought": {
        const payload = event.payload;
        steps.push({
          kind: "thought",
          seq: event.seq,
          text: typeof payload.text === "string" ? payload.text : "",
          thinking: payload.thinking === true,
        });
        break;
      }
      case "tool_use": {
        const payload = event.payload;
        const input =
          payload.input && typeof payload.input === "object"
            ? (payload.input as Record<string, unknown>)
            : {};
        steps.push({
          kind: "tool",
          seq: event.seq,
          name: typeof payload.name === "string" ? payload.name : "tool",
          input,
          result: undefined,
        });
        pendingToolStepIndexes.push(steps.length - 1);
        break;
      }
      case "tool_result": {
        const payload = event.payload;
        const pendingIndex = pendingToolStepIndexes.shift();
        const result = {
          isError: payload.isError === true,
          summary: typeof payload.summary === "string" ? payload.summary : "",
        };
        if (pendingIndex === undefined) {
          // No unpaired `tool_use` to attach to (shouldn't happen given the
          // sequential worker loop, but events could in principle be
          // replayed out of order or a `tool_use` could be missing from a
          // partial page of history) -- surface it as its own step instead
          // of silently dropping the result.
          const payloadName = typeof payload.name === "string" ? payload.name : "tool";
          steps.push({ kind: "tool", seq: event.seq, name: payloadName, input: {}, result });
          break;
        }
        const pendingStep = steps[pendingIndex];
        if (pendingStep && pendingStep.kind === "tool") {
          steps[pendingIndex] = { ...pendingStep, result };
        }
        break;
      }
      case "error": {
        const payload = event.payload;
        steps.push({
          kind: "error",
          seq: event.seq,
          message: typeof payload.message === "string" ? payload.message : "error",
          stderr: typeof payload.stderr === "string" ? payload.stderr : undefined,
        });
        break;
      }
      case "done":
        // No step -- see the doc comment on `RunStep` above.
        break;
      default:
        break;
    }
  }

  return steps;
}
