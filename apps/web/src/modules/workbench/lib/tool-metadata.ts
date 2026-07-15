import {
  FileIcon,
  FilePenLineIcon,
  FolderIcon,
  GlobeIcon,
  TerminalIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";

/**
 * Icon + Chinese label + argument-summary metadata for the sandbox's 5
 * known tools (prd.md "工具调用" requirement, apps/worker/src/tools.ts
 * `buildSandboxMcpServer`). Looked up by `payload.name` (exact match);
 * anything else falls back to `DEFAULT_TOOL_METADATA` ("通用工具调用"),
 * since the tool set is a closed enum today but new tools could be added
 * to the worker without a matching frontend release landing at the same
 * time.
 */
export type ToolMetadata = {
  icon: LucideIcon;
  label: string;
  /** Renders a one-line summary of `input` for the card's collapsed state. */
  summarize: (input: Record<string, unknown>) => string;
};

function stringField(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}

const TOOL_METADATA: Record<string, ToolMetadata> = {
  read_file: {
    icon: FileIcon,
    label: "读取文件",
    summarize: (input) => stringField(input, "path") ?? "(未知路径)",
  },
  write_file: {
    icon: FilePenLineIcon,
    label: "写入文件",
    summarize: (input) => stringField(input, "path") ?? "(未知路径)",
  },
  list_directory: {
    icon: FolderIcon,
    label: "查看目录",
    summarize: (input) => stringField(input, "path") ?? ".",
  },
  run_command: {
    icon: TerminalIcon,
    label: "执行命令",
    summarize: (input) => stringField(input, "command") ?? "(未知命令)",
  },
  expose_port: {
    icon: GlobeIcon,
    label: "暴露端口",
    summarize: (input) => {
      const port = input.port;
      return typeof port === "number" || typeof port === "string" ? String(port) : "(未知端口)";
    },
  },
};

export const DEFAULT_TOOL_METADATA: ToolMetadata = {
  icon: WrenchIcon,
  label: "工具调用",
  summarize: (input) => {
    try {
      return JSON.stringify(input);
    } catch {
      return "";
    }
  },
};

export function getToolMetadata(name: string): ToolMetadata {
  return TOOL_METADATA[name] ?? DEFAULT_TOOL_METADATA;
}
