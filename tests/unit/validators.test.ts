import { describe, expect, it } from "vitest";
import { hashInviteToken } from "@/lib/auth/invite-token";
import {
  emailSchema,
  inviteTokenSchema,
  loginSchema,
  passwordSchema,
} from "@/lib/validators/auth";
import {
  memberRoleSchema,
  slugCandidates,
  slugify,
  workspaceNameSchema,
} from "@/lib/validators/workspace";

describe("auth schemas", () => {
  it("normalizes email", () => {
    expect(emailSchema.parse("  Person@Example.com ")).toBe("person@example.com");
  });

  it("rejects an empty email", () => {
    expect(emailSchema.safeParse("   ").success).toBe(false);
  });

  it("requires a letter and a number in the password", () => {
    expect(passwordSchema.safeParse("letters").success).toBe(false);
    expect(passwordSchema.safeParse("12345678").success).toBe(false);
    expect(passwordSchema.parse("letters1")).toBe("letters1");
  });

  it("returns field errors for a login payload", () => {
    const result = loginSchema.safeParse({ email: "nope", password: "short" });
    expect(result.success).toBe(false);
  });

  it("accepts an invite token and rejects a short one", () => {
    expect(inviteTokenSchema.safeParse("abc").success).toBe(false);
    expect(inviteTokenSchema.safeParse("a".repeat(32)).success).toBe(true);
  });
});

describe("workspace schemas", () => {
  it("trims the workspace name", () => {
    expect(workspaceNameSchema.parse("  Acme  ")).toBe("Acme");
  });

  it("rejects a one-character name", () => {
    expect(workspaceNameSchema.safeParse("A").success).toBe(false);
  });

  it("builds a stable slug", () => {
    expect(slugify("  Café Bots!!! ")).toBe("cafe-bots");
    expect(slugify("Hello---World")).toBe("hello-world");
    expect(slugify("???")).toBe("workspace");
    expect(slugify("A".repeat(80)).length).toBeLessThanOrEqual(48);
  });

  it("adds numeric suffixes that stay inside the database limit", () => {
    const candidates = slugCandidates("Acme Support");
    expect(candidates[0]).toBe("acme-support");
    expect(candidates[1]).toBe("acme-support-2");
    expect(candidates).toHaveLength(6);
    expect(candidates.every((slug) => slug.length <= 60)).toBe(true);
  });

  it("accepts the two roles", () => {
    expect(memberRoleSchema.parse("owner")).toBe("owner");
    expect(memberRoleSchema.safeParse("admin").success).toBe(false);
  });
});

describe("invite token hash", () => {
  it("matches the SHA-256 hex vector used by Postgres digest", () => {
    expect(hashInviteToken("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
