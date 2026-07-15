/**
 * Drives a single Claude Agent SDK `query()` call for one agent run
 * (implement.md M3), streaming `SDKMessage`s into `run_events` via the
 * supplied recorder and returning the terminal result message.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { query, type CanUseTool, type McpSdkServerConfigWithInstance, type Options } from "@anthropic-ai/claude-agent-sdk";
import type { AskUserQuestion } from "@atoms/shared";

import type { RunEventRecorder } from "./runEvents";
import { SANDBOX_MCP_SERVER_NAME } from "./tools";

/**
 * Fixed local directory the Claude Agent SDK subprocess persists session
 * transcripts under when `persistSession: true` (R3, 2026-07-15). Resolved
 * relative to this package's own file location (not `process.cwd()`), same
 * convention as `packages/sandbox/src/template.ts`'s
 * `path.resolve(currentDir, ...)`, so it doesn't matter which directory the
 * worker process was launched from. `CLAUDE_CONFIG_DIR` (if already set in
 * the environment) always wins over this default.
 *
 * KNOWN LIMITATION (design.md R3 "agent.ts changes" / "Known limitation to
 * record, not silently paper over"): resuming a session (`Options.resume`)
 * only works if the transcript this writes is still on the *same host* that
 * later processes the resume job. This is safe today only because the
 * worker runs as a single process/instance (`concurrency: 1`, see
 * `runWorker.ts`) -- a future multi-instance/horizontally-scaled worker
 * would need a shared/replicated store instead (out of scope, see prd.md
 * "Out of Scope"). `tsx watch`'s restart-on-change during local dev is fine
 * since it's still the same host/disk.
 */
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CLAUDE_CONFIG_DIR = path.resolve(currentDir, "../.claude-sessions");

/**
 * Payload handed to `onAskUserQuestion` when the agent calls the built-in
 * `AskUserQuestion` tool and no synchronous answer is available.
 */
export type AskUserQuestionEvent = {
  toolUseId: string;
  questions: AskUserQuestion[];
  /** This run's SDK session id, if known yet (see `onSessionInit`) -- needed by the caller to persist `agent_runs.sdk_session_id` alongside the pause. */
  sessionId: string | undefined;
};

export type RunAgentQueryOptions = {
  prompt: string;
  systemPrompt: string;
  model: string;
  /** See `config.ts` `resolveProviderEnv` -- replaces the subprocess env entirely. */
  env: Record<string, string | undefined>;
  mcpServer: McpSdkServerConfigWithInstance;
  maxTurns: number;
  abortController: AbortController;
  recorder: RunEventRecorder;
  /**
   * Session id to resume (R3, 2026-07-15) -- set only when this call is
   * continuing a `waiting_for_input` run after the user answered. Loads
   * that session's prior transcript (see `persistSession`/`CLAUDE_CONFIG_DIR`
   * above) so the agent picks back up with its full prior reasoning/tool
   * state intact, rather than starting fresh.
   */
  resume?: string;
  /**
   * Called once, as soon as the SDK reports its session id (the stream's
   * first `system`/`init` message) -- for every run, not just ones that end
   * up asking a question (design.md: "cheap to always capture, useful for
   * future debugging/resume-adjacent features"). Fires before any
   * turn/tool-call happens, so it survives even a run that later throws
   * (timeout/genuine error) -- unlike the return value of this function,
   * which is only produced on a normal (non-throwing) return.
   */
  onSessionInit?: (sessionId: string) => Promise<void> | void;
  /**
   * Called when the agent calls `AskUserQuestion` and this run has no
   * synchronous answer for it (i.e. every fresh call -- see the doc comment
   * on `canUseTool` below for why this is *not* wired through the SDK's
   * `onUserDialog`/`request_user_dialog` mechanism). The caller
   * (`processRun.ts`) is expected to persist an `ask_user_question`
   * run_event and flip `agent_runs.status` to `"waiting_for_input"`; this
   * function then aborts the query so the run ends without being marked
   * done/failed (see `RunAgentQueryResult.pausedForUserInput`).
   */
  onAskUserQuestion?: (event: AskUserQuestionEvent) => Promise<void> | void;
};

export type RunAgentQueryResult = {
  /** `undefined` if the query stream ended without ever emitting a `result` message (e.g. aborted mid-stream). */
  isError: boolean;
  /** Final assistant-facing text, only set on success. */
  resultText?: string;
  /** Human-readable failure summary, only set on failure. */
  errorSummary?: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  /**
   * Set instead of throwing when the run paused on `AskUserQuestion` (R3)
   * -- a third, non-terminal outcome alongside success/failure. When set,
   * every other field above is meaningless (the query was aborted
   * mid-stream, before any `result` message); `processAgentRun` must not
   * treat this as `done`/`failed`.
   */
  pausedForUserInput?: AskUserQuestionEvent;
};

/** Loosely validates+narrows the `AskUserQuestion` tool's raw `input.questions` into `AskUserQuestion[]`, tolerating any extra/missing fields defensively (it's the model's own tool-call input, not something we've validated end-to-end before). */
function parseAskUserQuestions(input: Record<string, unknown>): AskUserQuestion[] {
  const raw = input.questions;
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((entry) => {
    const record = (entry ?? {}) as Record<string, unknown>;
    const rawOptions = Array.isArray(record.options) ? record.options : [];
    return {
      question: typeof record.question === "string" ? record.question : "",
      header: typeof record.header === "string" ? record.header : "",
      multiSelect: record.multiSelect === true,
      options: rawOptions.map((option) => {
        const optionRecord = (option ?? {}) as Record<string, unknown>;
        return {
          label: typeof optionRecord.label === "string" ? optionRecord.label : "",
          description: typeof optionRecord.description === "string" ? optionRecord.description : "",
          preview: typeof optionRecord.preview === "string" ? optionRecord.preview : undefined,
        };
      }),
    };
  });
}

/**
 * Runs the agent to completion (or until it errors/aborts/pauses on
 * `AskUserQuestion`), persisting `thought` events for assistant text/
 * thinking as they stream. `tool_use`/`tool_result` events are recorded by
 * the tool bridge itself (see `tools.ts`), not here, since it has direct
 * access to each call's real input/output without needing to correlate
 * stream blocks by id.
 */
export async function runAgentQuery(options: RunAgentQueryOptions): Promise<RunAgentQueryResult> {
  const { prompt, systemPrompt, model, env, mcpServer, maxTurns, abortController, recorder, resume, onSessionInit, onAskUserQuestion } =
    options;

  // Set (before aborting) only when *this* call's own `canUseTool` decided
  // to pause the run -- distinguishes "I aborted myself to pause" from any
  // other reason the shared `abortController` might fire (e.g.
  // `processRun.ts`'s wall-clock timeout, which reuses the same
  // controller). Only the former should be reported back as
  // `pausedForUserInput` instead of propagating as a thrown error.
  let pausedForUserInput: AskUserQuestionEvent | undefined;
  let sessionId: string | undefined;

  /**
   * Approves every tool call except `AskUserQuestion`, which it pauses
   * instead of answering (R3, 2026-07-15).
   *
   * This replaces the previous `permissionMode: "bypassPermissions"` +
   * `allowDangerouslySkipPermissions: true` combination, which is
   * incompatible with `AskUserQuestion` being available at all: verified
   * empirically (see the discovery spike this change was based on) that
   * `bypassPermissions` mode silently removes `AskUserQuestion` from the
   * model's tool list entirely (a headless "no human, no dialog possible"
   * mode strips it, rather than auto-answering it) -- so a `canUseTool`
   * callback that manually replicates "approve everything, no human in the
   * loop" for every *other* tool call is required just to keep
   * `AskUserQuestion` available at all.
   *
   * DISCOVERY NOTE on how the agent actually answers `AskUserQuestion` in
   * this SDK version (`@anthropic-ai/claude-agent-sdk@0.3.209`), superseding
   * design.md's original assumption:
   *
   * design.md assumed `Options.onUserDialog` + `Options.supportedDialogKinds`
   * (the `request_user_dialog` control-request protocol) was the mechanism,
   * with the dialog kind to be discovered empirically. That discovery *was*
   * done (static analysis of the bundled CLI found the tool's dialog
   * descriptor kind is the string `"permission_ask_user_question"` --
   * `AskUserQuestion`'s tool object is paired with that dialog kind in the
   * CLI's internal dialog-kind registry). However, actually wiring
   * `onUserDialog`/`supportedDialogKinds: ["permission_ask_user_question"]`
   * and running a real end-to-end test against a live model (see this
   * task's discovery scripts) showed `onUserDialog` is simply never invoked
   * for `AskUserQuestion` through the plain `query()` API -- with or without
   * `supportedDialogKinds` declared. The `request_user_dialog` protocol
   * appears reserved for a different internal consumer (a "remote bridge"/
   * mobile-control session, per adjacent strings like
   * `tengu_repl_bridge_dialog_kinds_declared` found in the same static
   * analysis), not the plain local SDK caller this worker is.
   *
   * What *does* work, confirmed by the same live test: the tool call goes
   * through the *ordinary* `canUseTool` control-request path like any other
   * tool, and the model only ever sees a real answer if this callback
   * supplies one via `PermissionResult.updatedInput.answers` (a
   * `{questionText: answerLabel}` map, matching the SDK's own
   * `AskUserQuestionOutput.answers` shape) -- there is no separate
   * "answer this pending dialog" step. Since a synchronous answer is never
   * available here (the actual human is on the other end of this product's
   * own UI, not attached to this process), this callback cannot supply a
   * real answer on the first call; it instead persists the question (via
   * `onAskUserQuestion`) and aborts, and the *resume* half of the flow
   * (`processRun.ts`) supplies the real answer as a brand-new user-turn
   * `prompt` string on the resumed `query()` call instead (also verified
   * empirically: `resume: sessionId` + a fresh prompt describing the
   * answer correctly continues the *same* session without re-triggering or
   * confusing the model about the already-recorded failed tool_result).
   */
  const canUseTool: CanUseTool = async (toolName, input, callOptions) => {
    if (toolName !== "AskUserQuestion") {
      return { behavior: "allow", updatedInput: input };
    }

    const event: AskUserQuestionEvent = {
      toolUseId: callOptions.toolUseID ?? "",
      questions: parseAskUserQuestions(input),
      sessionId,
    };
    pausedForUserInput = event;
    if (onAskUserQuestion) {
      await onAskUserQuestion(event);
    }
    abortController.abort();
    return { behavior: "deny", message: "Paused: waiting for the user to answer via the product UI." };
  };

  const queryOptions: Options = {
    model,
    env: { ...env, CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR?.trim() || DEFAULT_CLAUDE_CONFIG_DIR },
    systemPrompt,
    // Disable every built-in tool except `AskUserQuestion` (R3, 2026-07-15):
    // Bash/Read/Write/Edit/... stay off (the model must exclusively use the
    // sandbox-bridged MCP tools registered below, since built-in tools
    // would otherwise touch the *worker host* filesystem); `AskUserQuestion`
    // is the one addition, gating tool calls through `canUseTool` above
    // instead of the previous blanket `bypassPermissions` bypass.
    tools: ["AskUserQuestion"],
    mcpServers: { [SANDBOX_MCP_SERVER_NAME]: mcpServer },
    canUseTool,
    maxTurns,
    abortController,
    resume,
    // `Options.resume` continues the same session (not a fork) by default,
    // which is exactly what the resume flow needs -- see `forkSession`'s
    // doc comment if that default ever needs revisiting.
    //
    // `persistSession: true` (flipped from `false`, R3 2026-07-15): resuming
    // a session requires the CLI to have actually written its transcript
    // (see `DEFAULT_CLAUDE_CONFIG_DIR`'s doc comment above for the
    // single-worker-instance caveat this depends on). This reverses the
    // previous rationale ("the `messages` table + sandbox snapshot are this
    // project's source of truth, don't also persist a local CLI transcript
    // the worker process wouldn't reliably have access to across restarts")
    // -- still true for *conversation* history (`prompt.ts` keeps replaying
    // it as plain text, unchanged), but no longer viable for the ask-user
    // pause/resume flow specifically, which needs the SDK's own mid-turn
    // tool-call state (not just message history) intact across the pause.
    persistSession: true,
  };

  let inputTokens = 0;
  let outputTokens = 0;
  let durationMs = 0;
  let isError = true;
  let resultText: string | undefined;
  let errorSummary: string | undefined;

  try {
    for await (const message of query({ prompt, options: queryOptions })) {
      if (message.type === "system" && message.subtype === "init") {
        sessionId = message.session_id;
        if (onSessionInit) {
          await onSessionInit(sessionId);
        }
        continue;
      }

      if (message.type === "assistant") {
        for (const block of message.message.content) {
          if (block.type === "text" && block.text.trim().length > 0) {
            await recorder.record("thought", { text: block.text });
          } else if (block.type === "thinking" && block.thinking.trim().length > 0) {
            await recorder.record("thought", { text: block.thinking, thinking: true });
          }
        }
        if (message.error) {
          await recorder.record("error", { message: `Assistant error: ${message.error}` });
        }
        continue;
      }

      if (message.type === "result") {
        durationMs = message.duration_ms;
        inputTokens = message.usage.input_tokens;
        outputTokens = message.usage.output_tokens;
        isError = message.is_error;
        if (message.subtype === "success") {
          resultText = message.result;
        } else {
          errorSummary = `${message.subtype}${message.errors.length > 0 ? `: ${message.errors.join("; ")}` : ""}`;
        }
        continue;
      }
    }
  } catch (error) {
    if (!pausedForUserInput) {
      // Not our own pause abort (e.g. `processRun.ts`'s wall-clock timeout,
      // or a genuine subprocess/protocol error) -- preserve existing
      // behavior by letting it propagate to `processAgentRun`'s outer
      // try/catch, which records it as a failed run.
      throw error;
    }
  }

  if (pausedForUserInput) {
    return { isError: false, inputTokens, outputTokens, durationMs, pausedForUserInput };
  }

  return { isError, resultText, errorSummary, inputTokens, outputTokens, durationMs };
}
