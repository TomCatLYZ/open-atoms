"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * How close to the bottom (in px) the container has to be for it to still
 * count as "pinned" (design.md §5). Large enough to tolerate a couple of
 * rendered lines' worth of rounding/layout jitter without falsely
 * unpinning, small enough that a deliberate scroll-up reads as "the user
 * wants to read history, stop auto-following".
 */
const BOTTOM_THRESHOLD_PX = 80;

export type UseStickToBottomResult = {
  /** Whether the container should keep auto-scrolling to the bottom on new content. */
  isPinned: boolean;
  /** Scrolls the container to the bottom and re-pins it. */
  scrollToBottom: () => void;
};

/**
 * Chat panel auto-scroll (prd.md "自动滚动跟随", design.md §5): keeps
 * `containerRef`'s scrollable element pinned to its bottom while `deps`
 * changes (e.g. new streamed steps arriving), but stops following as soon
 * as the user scrolls away from the bottom, and only resumes once they
 * scroll back near it (or call `scrollToBottom`, e.g. from a "回到底部"
 * button).
 *
 * No distinction is made between a "user" scroll and a "programmatic" one:
 * a programmatic scroll always targets the bottom, so the distance-from-
 * bottom it produces is ~0 and never flips `isPinned` to `false` on its
 * own -- only an actual upward scroll away from the bottom does that.
 */
export function useStickToBottom(
  containerRef: RefObject<HTMLElement | null>,
  deps: readonly unknown[],
): UseStickToBottomResult {
  const [isPinned, setIsPinned] = useState(true);
  // `deps` is a fresh array every render; comparing its contents (not
  // identity) lets the "scroll on new content" effect below use a plain
  // array literal dependency without an infinite-render loop, and keeps
  // this hook's public contract ("pass whatever changes when new content
  // arrives") simple for callers.
  const depsKey = deps.join("|");
  const isPinnedRef = useRef(isPinned);

  useEffect(() => {
    isPinnedRef.current = isPinned;
  }, [isPinned]);

  const scrollToBottom = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    container.scrollTop = container.scrollHeight;
    setIsPinned(true);
  }, [containerRef]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    function handleScroll(): void {
      if (!container) {
        return;
      }
      const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
      setIsPinned(distanceFromBottom <= BOTTOM_THRESHOLD_PX);
    }

    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, [containerRef]);

  useEffect(() => {
    if (!isPinnedRef.current) {
      return;
    }
    const container = containerRef.current;
    if (!container) {
      return;
    }
    container.scrollTop = container.scrollHeight;
    // Deliberately keyed on `depsKey` (a stable string derived from the
    // caller's `deps`), not `containerRef`/`isPinnedRef` -- this effect's
    // whole point is to re-run only when new content actually changes the
    // dependency list, and read the latest `isPinned`/container via refs
    // otherwise (see doc comment above).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [depsKey]);

  return { isPinned, scrollToBottom };
}
