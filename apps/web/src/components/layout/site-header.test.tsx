import { render, screen } from "@testing-library/react";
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

  it("shows sign-in and account-creation links to unauthenticated visitors in both navigation layouts", async () => {
    render(await SiteHeader());

    expect(screen.getAllByRole("link", { name: "Sign in" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Create account" })).toHaveLength(2);
    expect(screen.getAllByRole("link", { name: "Sign in" })[0]).toHaveAttribute("href", "/login");
    expect(screen.getAllByRole("link", { name: "Create account" })[0]).toHaveAttribute("href", "/register");
  });

  it("keeps authenticated navigation free of sign-in and account-creation links", async () => {
    getUser.mockResolvedValue({ data: { user: { email: "owner@example.com" } } });

    render(await SiteHeader());

    expect(screen.getAllByRole("link", { name: "My projects" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Create account" })).not.toBeInTheDocument();
  });
});
