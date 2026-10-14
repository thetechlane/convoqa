import { describe, expect, it } from "vitest";
import { safeNextPath, safeSignOutPath, resolveAppUrl } from "@/lib/auth/paths";
import { pickActiveMembership, type Membership } from "@/lib/workspace/membership";
import { friendlyDatabaseError } from "@/lib/supabase/errors";

const membership = (id: string): Membership => ({
  workspaceId: id,
  role: "owner",
  acceptedAt: null,
  workspace: { id, name: id, slug: id, plan: "free" },
});

describe("safeNextPath", () => {
  it("keeps an in-app path", () => {
    expect(safeNextPath("/settings/members")).toBe("/settings/members");
    expect(safeNextPath("/invite/abc?x=1")).toBe("/invite/abc?x=1");
  });

  it("rejects external and auth destinations", () => {
    expect(safeNextPath("https://evil.test")).toBe("/bots");
    expect(safeNextPath("//evil.test")).toBe("/bots");
    expect(safeNextPath("/\\evil")).toBe("/bots");
    expect(safeNextPath("/login")).toBe("/bots");
    expect(safeNextPath(null)).toBe("/bots");
    expect(safeNextPath("/signup", "/onboarding")).toBe("/onboarding");
  });
});

describe("safeSignOutPath", () => {
  it("allows a login URL that returns to an invite", () => {
    expect(safeSignOutPath("/login?next=%2Finvite%2Fabc")).toBe(
      "/login?next=%2Finvite%2Fabc",
    );
  });

  it("drops protocol-relative login targets", () => {
    expect(safeSignOutPath("/login?next=https://evil.test")).toBe("/login");
    expect(safeSignOutPath(null)).toBe("/login");
  });
});

describe("resolveAppUrl", () => {
  it("prefers the configured app URL", () => {
    expect(resolveAppUrl("https://app.convoqa.test/", "http://localhost:3000")).toBe(
      "https://app.convoqa.test",
    );
    expect(resolveAppUrl(undefined, "http://localhost:3000")).toBe(
      "http://localhost:3000",
    );
  });
});

describe("pickActiveMembership", () => {
  it("uses the cookie when it still belongs to the user", () => {
    const memberships = [membership("a"), membership("b")];
    expect(pickActiveMembership(memberships, "b")?.workspaceId).toBe("b");
  });

  it("falls back to the first membership", () => {
    const memberships = [membership("a")];
    expect(pickActiveMembership(memberships, "missing")?.workspaceId).toBe("a");
    expect(pickActiveMembership([], "a")).toBeNull();
  });
});

describe("friendlyDatabaseError", () => {
  it("maps known database failures", () => {
    expect(
      friendlyDatabaseError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "workspaces_slug_key"',
      }),
    ).toMatch(/already taken/);
    expect(
      friendlyDatabaseError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "workspace_members_workspace_email_key"',
      }),
    ).toMatch(/already on this workspace/);
    expect(friendlyDatabaseError({ message: "bot limit reached" })).toMatch(/another bot/);
    expect(friendlyDatabaseError({ message: "page limit reached" })).toMatch(/another page/);
    expect(
      friendlyDatabaseError({ message: "workspace must keep an active owner" }),
    ).toMatch(/needs an owner/);
    expect(friendlyDatabaseError({ message: "relation does not exist" })).toBe(
      "Something went wrong. Try again.",
    );
  });
});
