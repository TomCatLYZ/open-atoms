import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMessageRunSteps } from "@/modules/workbench/hooks/use-message-run-steps";

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("useMessageRunSteps", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("stays idle and fetches nothing until load() is called", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useMessageRunSteps("message-1"));

    expect(result.current.status).toBe("idle");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches GET /api/messages/[id]/run-events on load() and exposes the loaded events/run status", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        success: true,
        run: { id: "run-1", status: "done" },
        events: [{ runId: "run-1", seq: 1, type: "thought", payload: { text: "Hi" }, createdAt: "2026-01-01T00:00:00.000Z" }],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useMessageRunSteps("message-1"));

    act(() => {
      result.current.load();
    });

    expect(fetchMock).toHaveBeenCalledWith("/api/messages/message-1/run-events");
    expect(result.current.status).toBe("loading");

    await waitFor(() => expect(result.current.status).toBe("loaded"));

    expect(result.current.runStatus).toBe("done");
    expect(result.current.events).toHaveLength(1);
  });

  it("does not refetch on a second load() call once already loading/loaded", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ success: true, run: null, events: [] }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useMessageRunSteps("message-1"));

    act(() => {
      result.current.load();
    });
    act(() => {
      result.current.load();
    });

    await waitFor(() => expect(result.current.status).toBe("loaded"));

    act(() => {
      result.current.load();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("surfaces a server-reported error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ success: false, error: "Message not found" }));
    vi.stubGlobal("fetch", fetchMock);

    const { result } = renderHook(() => useMessageRunSteps("missing-message"));

    act(() => {
      result.current.load();
    });

    await waitFor(() => expect(result.current.status).toBe("error"));
    expect(result.current.error).toBe("Message not found");
  });
});
