import { createHash, randomBytes } from "node:crypto";

/** Matches encode(digest(token, 'sha256'), 'hex') in the database. */
export function hashInviteToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function createInviteToken() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashInviteToken(token) };
}
