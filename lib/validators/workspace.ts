import { z } from "zod";

export const workspaceNameSchema = z
  .string()
  .trim()
  .min(2, "Use at least 2 characters.")
  .max(80, "Use at most 80 characters.");

export const memberRoleSchema = z.enum(["owner", "member"], {
  error: "Choose owner or member.",
});

export const memberIdSchema = z.uuid("That member was not found.");

/** URL-safe slug, at most 48 characters, used before the database uniqueness check. */
export function slugify(name: string) {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "workspace";
}

export function slugCandidates(name: string) {
  const base = slugify(name);
  return [base, ...Array.from({ length: 5 }, (_, index) => `${base}-${index + 2}`)];
}
