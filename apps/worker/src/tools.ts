/**
 * Agent tool bridge (implement.md M3): maps the Claude Agent SDK's tool
 * calls onto @atoms/sandbox operations, so the agent reads/writes files and
 * runs commands inside the project's sandbox rather than the worker host.
 *
 * Registered as an in-process MCP server (`createSdkMcpServer`) with the
 * query's built-in tools disabled entirely (`Options.tools: []`, see
 * `agent.ts`) -- these are the *only* tools the model has access to.
 */
import {
  execInSandbox,
  execInSandboxBackground,
  listSandboxDirectory,
  readFileFromSandbox,
  shellQuotePath,
  writeFileToSandbox,
  PROJECT_DIR,
  type SandboxHandle,
} from "@atoms/sandbox";
import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

/** Name this MCP server is registered under (tools appear to the model as `mcp__sandbox__<tool>`). */
export const SANDBOX_MCP_SERVER_NAME = "sandbox";

/** Foreground command timeout defaults/cap (design.md Rollout: per-run hard limits). */
const DEFAULT_COMMAND_TIMEOUT_MS = 2 * 60_000;
const MAX_COMMAND_TIMEOUT_MS = 5 * 60_000;

/** Cap on stdout/stderr text kept in a tool result, to bound context/DB growth. */
const OUTPUT_TRUNCATE_LIMIT = 8_000;

function resolveProjectPath(path: string): string {
  return path.startsWith("/") ? path : `${PROJECT_DIR}/${path}`;
}

function truncate(text: string): string {
  return text.length > OUTPUT_TRUNCATE_LIMIT
    ? `${text.slice(0, OUTPUT_TRUNCATE_LIMIT)}\n... (truncated)`
    : text;
}

function textResult(text: string, isError = false): CallToolResult {
  return { content: [{ type: "text", text }], isError };
}

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return textResult(message, true);
}

/** Reports a single tool call's outcome for `run_events` logging (M3). */
export type ToolEventRecorder = (
  name: string,
  input: Record<string, unknown>,
  result: { isError: boolean; summary: string },
) => Promise<void>;

export type SandboxToolsOptions = {
  handle: SandboxHandle;
  /** Called once per tool call with the outcome, for `run_events` logging. */
  onToolCall?: ToolEventRecorder;
};

/**
 * Wraps a tool handler so every call is reported to `onToolCall` exactly
 * once, regardless of what the underlying sandbox operation returns.
 */
function withEventLogging<Args extends Record<string, unknown>>(
  name: string,
  onToolCall: ToolEventRecorder | undefined,
  handler: (input: Args) => Promise<CallToolResult>,
): (input: Args) => Promise<CallToolResult> {
  return async (input) => {
    const result = await handler(input);
    if (onToolCall) {
      const firstBlock = result.content[0];
      const summary = firstBlock && firstBlock.type === "text" ? firstBlock.text : "";
      await onToolCall(name, input, { isError: result.isError ?? false, summary });
    }
    return result;
  };
}

/**
 * Builds the in-process MCP server exposing the agent's sandbox tool bridge
 * for a single run's sandbox.
 */
export function buildSandboxMcpServer(options: SandboxToolsOptions): McpSdkServerConfigWithInstance {
  const { handle, onToolCall } = options;

  const readFileTool = tool(
    "read_file",
    "Read a UTF-8 text file from the project directory inside the sandbox.",
    { path: z.string().describe("File path, relative to the project root or absolute inside it.") },
    withEventLogging<{ path: string }>("read_file", onToolCall, async ({ path }) => {
      try {
        const content = await readFileFromSandbox(handle, resolveProjectPath(path));
        return textResult(content);
      } catch (error) {
        return errorResult(error);
      }
    }),
  );

  const writeFileTool = tool(
    "write_file",
    "Write (creating or overwriting) a UTF-8 text file in the project directory inside the sandbox. Creates parent directories as needed.",
    {
      path: z.string().describe("File path, relative to the project root or absolute inside it."),
      content: z.string().describe("Full new content of the file."),
    },
    withEventLogging<{ path: string; content: string }>("write_file", onToolCall, async ({ path, content }) => {
      try {
        const targetPath = resolveProjectPath(path);
        const parentDir = targetPath.split("/").slice(0, -1).join("/") || "/";
        await execInSandbox(handle, `mkdir -p ${shellQuotePath(parentDir)}`);
        await writeFileToSandbox(handle, targetPath, content);
        return textResult(`Wrote ${content.length} bytes to ${targetPath}.`);
      } catch (error) {
        return errorResult(error);
      }
    }),
  );

  const listDirectoryTool = tool(
    "list_directory",
    "List the entries (files and directories, non-recursive) of a directory inside the sandbox project.",
    {
      path: z
        .string()
        .optional()
        .describe("Directory path, relative to the project root or absolute inside it. Defaults to the project root."),
    },
    withEventLogging<{ path?: string }>("list_directory", onToolCall, async ({ path }) => {
      try {
        const targetPath = path ? resolveProjectPath(path) : PROJECT_DIR;
        const entries = await listSandboxDirectory(handle, targetPath);
        const listing = entries
          .map((entry) => `${entry.type === "dir" ? "d" : "-"} ${entry.name}`)
          .sort()
          .join("\n");
        return textResult(listing.length > 0 ? listing : "(empty directory)");
      } catch (error) {
        return errorResult(error);
      }
    }),
  );

  const runCommandTool = tool(
    "run_command",
    "Run a shell command inside the sandbox project directory (or a given cwd). Use `background: true` only for long-running processes that must keep running (e.g. `pnpm dev`); use it in the foreground for everything else (install/build/lint/one-off checks) so you see the exit code and output.",
    {
      command: z.string().describe("Shell command to run, e.g. `pnpm install` or `pnpm build`."),
      cwd: z
        .string()
        .optional()
        .describe("Working directory, relative to the project root or absolute inside it. Defaults to the project root."),
      background: z
        .boolean()
        .optional()
        .describe("Run the command in the background instead of waiting for it to finish (default false)."),
      timeoutMs: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          `Timeout in milliseconds for a foreground command (default ${DEFAULT_COMMAND_TIMEOUT_MS}, max ${MAX_COMMAND_TIMEOUT_MS}).`,
        ),
    },
    withEventLogging<{ command: string; cwd?: string; background?: boolean; timeoutMs?: number }>(
      "run_command",
      onToolCall,
      async ({ command, cwd, background, timeoutMs }) => {
        const workingDir = cwd ? resolveProjectPath(cwd) : PROJECT_DIR;
        try {
          if (background) {
            const bgProcess = await execInSandboxBackground(handle, command, { cwd: workingDir });
            return textResult(
              `Started in the background (pid ${bgProcess.pid}). The sandbox (and this process) is destroyed when the run ends -- it does not persist across runs. Use another run_command call (e.g. curl a local port, or a health-check command) to verify it started successfully.`,
            );
          }
          const timeout = Math.min(timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS, MAX_COMMAND_TIMEOUT_MS);
          const result = await execInSandbox(handle, command, { cwd: workingDir, timeoutMs: timeout });
          const text = `exit code: ${result.exitCode}\n--- stdout ---\n${truncate(result.stdout)}\n--- stderr ---\n${truncate(result.stderr)}`;
          return textResult(text, result.exitCode !== 0);
        } catch (error) {
          return errorResult(error);
        }
      },
    ),
  );

  return createSdkMcpServer({
    name: SANDBOX_MCP_SERVER_NAME,
    tools: [readFileTool, writeFileTool, listDirectoryTool, runCommandTool],
  });
}
