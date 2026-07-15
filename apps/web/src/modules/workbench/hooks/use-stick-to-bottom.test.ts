import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useStickToBottom } from "@/modules/workbench/hooks/use-stick-to-bottom";

/**
 * jsdom doesn't perform real layout, so `scrollHeight`/`clientHeight` are
 * both always 0 by default -- these tests stub them (a standard pattern
 * for testing scroll-driven logic in jsdom) to exercise the distance-from-
 * bottom calculation without needing a real browser (design.md §5).
 */
function makeContainer(overrides: { scrollHeight: number; clientHeight: number; scrollTop: number }): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "scrollHeight", { value: overrides.scrollHeight, configurable: true });
  Object.defineProperty(container, "clientHeight", { value: overrides.clientHeight, configurable: true });
  container.scrollTop = overrides.scrollTop;
  return container;
}

describe("useStickToBottom", () => {
  it("starts pinned by default", () => {
    const container = makeContainer({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });
    const containerRef = { current: container };

    const { result } = renderHook(() => useStickToBottom(containerRef, []));

    expect(result.current.isPinned).toBe(true);
  });

  it("unpins once the user scrolls further than the bottom threshold away", () => {
    const container = makeContainer({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });
    const containerRef = { current: container };

    const { result } = renderHook(() => useStickToBottom(containerRef, []));

    act(() => {
      // distance-from-bottom = 1000 - 200 - 400 = 400px, well past the 80px threshold.
      container.scrollTop = 200;
      container.dispatchEvent(new Event("scroll"));
    });

    expect(result.current.isPinned).toBe(false);
  });

  it("re-pins once the user scrolls back within the bottom threshold", () => {
    const container = makeContainer({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });
    const containerRef = { current: container };

    const { result } = renderHook(() => useStickToBottom(containerRef, []));

    act(() => {
      // Mounting while pinned snaps the container to the bottom (see the
      // "auto-scrolls" test below), so the user's scroll-up has to happen
      // after mount to actually move `scrollTop` away from it.
      container.scrollTop = 200;
      container.dispatchEvent(new Event("scroll"));
    });
    expect(result.current.isPinned).toBe(false);

    act(() => {
      // distance-from-bottom = 1000 - 590 - 400 = 10px, within the 80px threshold.
      container.scrollTop = 590;
      container.dispatchEvent(new Event("scroll"));
    });

    expect(result.current.isPinned).toBe(true);
  });

  it("scrollToBottom scrolls the container to the bottom and re-pins", () => {
    const container = makeContainer({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });
    const containerRef = { current: container };

    const { result } = renderHook(() => useStickToBottom(containerRef, []));

    act(() => {
      container.scrollTop = 200;
      container.dispatchEvent(new Event("scroll"));
    });
    expect(result.current.isPinned).toBe(false);

    act(() => {
      result.current.scrollToBottom();
    });

    expect(container.scrollTop).toBe(1000);
    expect(result.current.isPinned).toBe(true);
  });

  it("auto-scrolls to the bottom when deps change while pinned", () => {
    const container = makeContainer({ scrollHeight: 500, clientHeight: 400, scrollTop: 100 });
    const containerRef = { current: container };

    const { rerender } = renderHook(({ deps }) => useStickToBottom(containerRef, deps), {
      initialProps: { deps: [1] as unknown[] },
    });

    Object.defineProperty(container, "scrollHeight", { value: 900, configurable: true });
    act(() => {
      rerender({ deps: [2] });
    });

    expect(container.scrollTop).toBe(900);
  });

  it("does not auto-scroll on deps change once unpinned", () => {
    const container = makeContainer({ scrollHeight: 500, clientHeight: 400, scrollTop: 500 });
    const containerRef = { current: container };

    const { rerender } = renderHook(({ deps }) => useStickToBottom(containerRef, deps), {
      initialProps: { deps: [1] as unknown[] },
    });

    act(() => {
      // Scroll away from the bottom (mounting while pinned snaps `scrollTop`
      // to `scrollHeight`, so this has to happen after mount).
      container.scrollTop = 0;
      container.dispatchEvent(new Event("scroll"));
    });

    Object.defineProperty(container, "scrollHeight", { value: 900, configurable: true });
    act(() => {
      rerender({ deps: [2] });
    });

    expect(container.scrollTop).toBe(0);
  });
});
