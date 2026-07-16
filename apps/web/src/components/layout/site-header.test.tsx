import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SiteHeader } from "@/components/layout/site-header";

const { getUser } = vi.hoisted(() => ({
  getUser: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      getUser,
    },
  })),
}));

vi.mock("@/components/layout/sign-out-button", () => ({
  SignOutButton: () => null,
}));

describe("SiteHeader", () => {
  beforeEach(() => {
    getUser.mockResolvedValue({ data: { user: null } });
  });

  it("keeps anonymous account actions in the bottom sidebar area and out of primary navigation", async () => {
    render(await SiteHeader());

    for (const navigation of screen.getAllByRole("navigation", { name: "Primary navigation" })) {
      expect(within(navigation).queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
      expect(within(navigation).queryByRole("link", { name: "Create account" })).not.toBeInTheDocument();
    }

    const sidebar = screen.getByRole("complementary");
    const accountActions = within(sidebar).getByRole("group", { name: "Account actions" });
    expect(within(accountActions).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(within(accountActions).getByRole("link", { name: "Create account" })).toHaveAttribute("href", "/register");

    const collapseControl = screen.getByTitle("Toggle sidebar");
    expect(accountActions.compareDocumentPosition(collapseControl) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    const mobileHeader = screen.getByRole("banner");
    expect(within(mobileHeader).getByRole("link", { name: "Sign in" })).not.toHaveTextContent("Sign in");
    expect(within(mobileHeader).getByRole("link", { name: "Create account" })).not.toHaveTextContent("Create account");
  });

  it("keeps authenticated navigation free of sign-in and account-creation links", async () => {
    getUser.mockResolvedValue({ data: { user: { email: "owner@example.com" } } });

    render(await SiteHeader());

    expect(screen.getAllByRole("link", { name: "My projects" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create account" })).not.toBeInTheDocument();
  });
});
