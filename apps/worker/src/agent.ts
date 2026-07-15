/**
 * Drives a single Claude Agent SDK `query()` call for one agent run
 * (implement.md M3), streaming `SDKMessage`s into `run_events` via the
 * supplied recorder and returning the terminal result message.
 */
import { query, type McpSdkServerConfigWithInstance, type Options } from "@anthropic-ai/claude-agent-sdk";

import type { RunEventRecorder } from "./runEvents";
import { SANDBOX_MCP_SERVER_NAME } from "./tools";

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
};

/**
 * Runs the agent to completion (or until it errors/aborts), persisting
 * `thought` events for assistant text/thinking as they stream. `tool_use`/
 * `tool_result` events are recorded by the tool bridge itself (see
 * `tools.ts`), not here, since it has direct access to each call's real
 * input/output without needing to correlate stream blocks by id.
 */
export async function runAgentQuery(options: RunAgentQueryOptions): Promise<RunAgentQueryResult> {
  const { prompt, systemPrompt, model, env, mcpServer, maxTurns, abortController, recorder } = options;

  const queryOptions: Options = {
    model,
    env,
    systemPrompt,
    // Disable every built-in tool (Bash/Read/Write/Edit/...): the model must
    // exclusively use the sandbox-bridged MCP tools registered below, since
    // built-in tools would otherwise touch the *worker host* filesystem.
    tools: [],
    mcpServers: { [SANDBOX_MCP_SERVER_NAME]: mcpServer },
    // Headless worker process: there is no human to approve tool calls, and
    // the only tools available are already sandboxed, so bypassing the
    // interactive permission system is required and safe.
    permissionMode: "bypassPermissions",
    allowDangerouslySkipPermissions: true,
    maxTurns,
    abortController,
    // The `messages` table (Postgres) + sandbox snapshot (object storage)
    // are this project's source of truth (design.md D3); don't also persist
    // a local CLI session transcript the worker process wouldn't reliably
    // have access to across restarts (see `prompt.ts`).
    persistSession: false,
  };

  let inputTokens = 0;
  let outputTokens = 0;
  let durationMs = 0;
  let isError = true;
  let resultText: string | undefined;
  let errorSummary: string | undefined;

  for await (const message of query({ prompt, options: queryOptions })) {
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

  return { isError, resultText, errorSummary, inputTokens, outputTokens, durationMs };
}
