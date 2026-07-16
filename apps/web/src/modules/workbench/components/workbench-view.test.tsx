import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkbenchView } from "@/modules/workbench/components/workbench-view";
import type { UseWorkbenchResult } from "@/modules/workbench/hooks/use-workbench";
import type { Project } from "@/modules/workbench/types";

const PROJECT: Project = {
  id: "project-1",
  ownerId: "owner-1",
  name: "Demo Project",
  slug: "demo-project",
  status: "active",
  snapshotKey: "projects/project-1/snapshot.tar.gz",
  activeSandboxId: null,
  sandboxLastUsedAt: null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

const WORKBENCH: UseWorkbenchResult = {
  messages: [],
  run: undefined,
  events: [],
  isSending: false,
  sendError: undefined,
  sendMessage: vi.fn(),
  answerQuestion: vi.fn(),
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
  });
}

describe("WorkbenchView", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("saves an edited snapshot file with an explicit save action", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      if (url.endsWith("/files")) {
        return jsonResponse({
          success: true,
          hasSnapshot: true,
          files: [{ path: "src/main.ts", type: "file" }],
        });
      }
      if (init?.method === "PUT") {
        return jsonResponse({ success: true });
      }
      return jsonResponse({ success: true, content: "export const value = 1;", truncated: false });
    });
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();

    render(<WorkbenchView project={PROJECT} workbench={WORKBENCH} />);
    await user.click(screen.getByRole("button", { name: "Code" }));
    await user.click(await screen.findByRole("button", { name: "main.ts" }));

    const editor = await screen.findByRole("textbox", { name: "Edit src/main.ts" });
    await user.clear(editor);
    await user.type(editor, "export const value = 2;");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/projects/demo-project/files/content",
        expect.objectContaining({ method: "PUT" }),
      );
    });
    const saveCall = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(saveCall?.[1]?.body).toBe(JSON.stringify({ path: "src/main.ts", content: "export const value = 2;" }));
    expect(await screen.findByRole("button", { name: "Saved" })).toBeInTheDocument();
  });
});
