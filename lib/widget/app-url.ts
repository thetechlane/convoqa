export function readAppUrl() {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) throw new Error("Set NEXT_PUBLIC_APP_URL.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Set NEXT_PUBLIC_APP_URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Set NEXT_PUBLIC_APP_URL.");
  }
  return { origin: url.origin, host: url.hostname };
}
