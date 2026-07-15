import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

/**
 * Vitest + React Testing Library configuration smoke test (implement.md M0).
 * Verifies jsdom environment, JSX/TSX transform, and RTL/jest-dom matchers
 * all work end-to-end. Safe to delete/replace once M2/M3 land real tests
 * that exercise this same setup.
 */
describe("vitest config smoke test", () => {
  it("runs basic assertions", () => {
    expect(1 + 1).toBe(2);
  });

  it("renders a React component in jsdom", () => {
    render(<div data-testid="smoke">hello</div>);
    expect(screen.getByTestId("smoke")).toHaveTextContent("hello");
  });
});
