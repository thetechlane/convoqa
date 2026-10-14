import { createHmac, timingSafeEqual } from "node:crypto";

/** Meta sends `sha256=` plus the hex HMAC of the raw body. */
export function verifyWhatsappSignature(raw: string, header: string | null, secret: string) {
  if (!secret || !header) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(raw, "utf8").digest("hex")}`;
  const left = Buffer.from(header);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
