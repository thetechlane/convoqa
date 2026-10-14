const VISITOR_TOKEN = /^[A-Za-z0-9_-]{20,128}$/;

export function readVisitorToken(value: string | null) {
  const token = value?.trim() ?? "";
  if (!VISITOR_TOKEN.test(token)) return null;
  return token;
}

export function bearerToken(header: string | null) {
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1] ?? null;
}
