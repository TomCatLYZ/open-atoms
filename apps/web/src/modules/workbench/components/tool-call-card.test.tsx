import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ToolCallCard } from "@/modules/workbench/components/tool-call-card";
import type { RunStep } from "@/modules/workbench/lib/group-run-events";

type ToolStep = Extract<RunStep, { kind: "tool" }>;

function toolStep(overrides: Partial<ToolStep>): ToolStep {
  return {
    kind: "tool",
    seq: 1,
    name: "read_file",
    input: { path: "src/index.ts" },
    result: { isError: false, summary: "file contents" },
    ...overrides,
  };
}

describe("ToolCallCard", () => {
  it("maps known tool names to their Chinese label and argument summary", () => {
    render(<ToolCallCard step={toolStep({ name: "run_command", input: { command: "pnpm install" } })} />);

    expect(screen.getByText("执行命令")).toBeInTheDocument();
    expect(screen.getByText("pnpm install")).toBeInTheDocument();
  });

  it("falls back to a generic label for an unrecognized tool name", () => {
    render(<ToolCallCard step={toolStep({ name: "some_future_tool", input: { foo: "bar" } })} />);

    expect(screen.getByText("工具调用")).toBeInTheDocument();
  });

  it("shows an in-progress indicator when there is no result yet", () => {
    render(<ToolCallCard step={toolStep({ result: undefined })} />);

    expect(screen.getByText("进行中…")).toBeInTheDocument();
  });

  it("is collapsed by default and expands on click to reveal input/result", async () => {
    const user = userEvent.setup();
    render(
      <ToolCallCard
        step={toolStep({
          name: "list_directory",
          input: { path: "src" },
          result: { isError: false, summary: "index.ts and components/ found" },
        })}
      />,
    );

    expect(screen.queryByText("index.ts and components/ found")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button"));

    expect(await screen.findByText("index.ts and components/ found")).toBeInTheDocument();
  });

  it("uses the destructive color language when result.isError is true", () => {
    render(
      <ToolCallCard
        step={toolStep({
          name: "run_command",
          input: { command: "pnpm build" },
          result: { isError: true, summary: "build failed" },
        })}
      />,
    );

    const label = screen.getByText("执行命令");
    expect(label).toHaveClass("text-destructive");
  });
});
