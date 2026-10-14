/** First forwarded hop, then x-real-ip. Characters outside an IP are dropped. */
export function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim() ?? "";
  const raw = first || request.headers.get("x-real-ip")?.trim() || "";
  const cleaned = raw.replace(/[^a-zA-Z0-9:.]/g, "").slice(0, 64);
  return cleaned || "unknown";
}
