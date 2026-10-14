import { normalizePageUrl } from "@/lib/crawl/url";

const COLOR = /^#[0-9a-fA-F]{6}$/;

export function readColor(value: string) {
  return COLOR.test(value) ? value : "#115e59";
}

export function readPosition(value: string): "left" | "right" {
  return value === "left" ? "left" : "right";
}

export function readLauncher(value: string) {
  const text = value.trim().slice(0, 24);
  return text || "Chat";
}

/** Public avatar URLs are https and must not point at a private host. */
export function readAvatar(value: string | null | undefined) {
  if (!value?.trim()) return null;
  const url = normalizePageUrl(value);
  if (!url || url.protocol !== "https:") return null;
  return url.toString();
}

export function readWebhookUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const url = normalizePageUrl(trimmed);
  if (!url || url.protocol !== "https:") return null;
  return url.toString();
}
