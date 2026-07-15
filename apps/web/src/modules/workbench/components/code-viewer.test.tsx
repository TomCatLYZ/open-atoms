import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CodeViewer } from "@/modules/workbench/components/code-viewer";

describe("CodeViewer", () => {
  it("renders the plain whitespace-pre-wrap fallback while content is still loading", () => {
    const { container } = render(<CodeViewer path="src/index.ts" content={undefined} />);

    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(pre).toHaveClass("whitespace-pre-wrap");
    expect(pre?.textContent).toBe("Loading…");
  });

  it("renders the plain fallback (never crashes) for an extension with no language mapping", async () => {
    const { container } = render(<CodeViewer path="data.unknownext" content="some raw bytes" />);

    const pre = container.querySelector("pre");
    expect(pre).not.toBeNull();
    expect(pre?.textContent).toBe("some raw bytes");

    // Give any stray microtasks a chance to run -- there should be none for
    // an unmapped extension, so the fallback must still be there afterwards.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.querySelector("pre")).not.toBeNull();
    expect(container.querySelector("pre")?.textContent).toBe("some raw bytes");
  });

  it("replaces the plain fallback with Shiki-highlighted markup once codeToHtml resolves", async () => {
    const { container } = render(
      <CodeViewer path="src/index.ts" content="const greeting: string = 'hi';" />,
    );

    // Before the async highlight resolves, the plain fallback is shown.
    expect(container.querySelector("pre.whitespace-pre-wrap")).not.toBeNull();

    await waitFor(
      () => {
        expect(container.querySelector("pre.shiki")).not.toBeNull();
      },
      { timeout: 10000 },
    );

    const highlightedPre = container.querySelector("pre.shiki");
    expect(highlightedPre?.querySelector("code")).not.toBeNull();
    expect(highlightedPre?.textContent).toContain("greeting");
    // The plain fallback <pre> should no longer be rendered once highlighting
    // has succeeded.
    expect(container.querySelector("pre.whitespace-pre-wrap")).toBeNull();
  }, 15000);
});
