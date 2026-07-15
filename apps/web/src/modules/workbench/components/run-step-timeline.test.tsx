import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { RunStepTimeline } from "@/modules/workbench/components/run-step-timeline";
import type { RunStep } from "@/modules/workbench/lib/group-run-events";

const STEPS: RunStep[] = [
  { kind: "thought", seq: 1, text: "Looking at the request.", thinking: true },
  {
    kind: "tool",
    seq: 2,
    name: "read_file",
    input: { path: "package.json" },
    result: { isError: false, summary: "{}" },
  },
  { kind: "error", seq: 3, message: "Something went wrong" },
];

describe("RunStepTimeline", () => {
  it("shows the '已处理 N 步' summary using the grouped step count", () => {
    render(<RunStepTimeline steps={STEPS} status="done" defaultOpen={false} />);

    expect(screen.getByText("已处理 3 步")).toBeInTheDocument();
  });

  it("renders open by default when defaultOpen is true, showing step content immediately", () => {
    render(<RunStepTimeline steps={STEPS} status="running" defaultOpen />);

    expect(screen.getByText("Looking at the request.")).toBeInTheDocument();
    expect(screen.getByText("读取文件")).toBeInTheDocument();
    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
  });

  it("stays collapsed by default when defaultOpen is false, and expands on click", async () => {
    const user = userEvent.setup();
    render(<RunStepTimeline steps={STEPS} status="done" defaultOpen={false} />);

    expect(screen.queryByText("Looking at the request.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /已处理 3 步/ }));

    expect(await screen.findByText("Looking at the request.")).toBeInTheDocument();
  });

  it("reflects a failed run status in the summary label", () => {
    render(<RunStepTimeline steps={STEPS} status="failed" defaultOpen={false} />);

    expect(screen.getByText("已处理 3 步（失败）")).toBeInTheDocument();
  });
});
