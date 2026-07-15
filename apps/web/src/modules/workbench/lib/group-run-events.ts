import type { AskUserQuestion, RunEventMessage } from "@atoms/shared";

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
 * - An `ask_user_question` event becomes a step immediately (`answers:
 *   undefined`, i.e. "awaiting the user"); the matching `ask_user_answer`
 *   event (if/when it arrives, once the user submits via the workbench UI
 *   and the resume job starts, see `apps/worker/src/processRun.ts`) fills in
 *   `answers` on that same step, the same pairing pattern as `tool`/
 *   `tool_result` above. A run only ever has one unanswered
 *   `ask_user_question` step at a time -- the run pauses immediately after
 *   asking, so nothing else can happen (and no new `ask_user_question` can
 *   arrive) until it's answered.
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
  | { kind: "error"; seq: number; message: string; stderr?: string }
  | {
      kind: "ask_user_question";
      seq: number;
      toolUseId: string;
      questions: AskUserQuestion[];
      answers: Record<string, string> | undefined;
    };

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
      case "ask_user_question": {
        const payload = event.payload;
        steps.push({
          kind: "ask_user_question",
          seq: event.seq,
          toolUseId: typeof payload.toolUseId === "string" ? payload.toolUseId : "",
          questions: Array.isArray(payload.questions) ? (payload.questions as AskUserQuestion[]) : [],
          answers: undefined,
        });
        break;
      }
      case "ask_user_answer": {
        const payload = event.payload;
        const answers =
          payload.answers && typeof payload.answers === "object"
            ? (payload.answers as Record<string, string>)
            : {};
        // Pair with the most recent unanswered `ask_user_question` step
        // (there is at most one at any given time -- see the doc comment on
        // `RunStep` above), searching from the end since it's always the
        // latest one, not necessarily the last step overall (index-wise) if
        // this event were ever replayed out of order.
        for (let index = steps.length - 1; index >= 0; index -= 1) {
          const candidate = steps[index];
          if (candidate?.kind === "ask_user_question" && candidate.answers === undefined) {
            steps[index] = { ...candidate, answers };
            break;
          }
        }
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
