import { createHmac, timingSafeEqual } from "node:crypto";

export function razorpaySignature(rawBody: string, secret: string) {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

/** Compares the hex HMAC of the raw body with the x-razorpay-signature header. */
export function verifyRazorpaySignature(
  rawBody: string,
  header: string | null,
  secret: string,
) {
  if (!header || !secret) return false;
  const expected = razorpaySignature(rawBody, secret);
  const received = header.trim();
  const left = Buffer.from(expected);
  const right = Buffer.from(received);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
