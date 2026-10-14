export type InboundWhatsapp = {
  phoneNumberId: string;
  from: string;
  messageId: string;
  text: string;
};

function asRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function textOf(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** Text messages only. Status callbacks and other types are ignored. */
export function readInboundWhatsapp(body: unknown): InboundWhatsapp[] {
  const root = asRecord(body);
  const entries = root?.entry;
  if (!Array.isArray(entries)) return [];
  const found: InboundWhatsapp[] = [];
  for (const entry of entries) {
    const changes = asRecord(entry)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = asRecord(asRecord(change)?.value);
      if (!value) continue;
      const phoneNumberId = textOf(asRecord(value.metadata)?.phone_number_id);
      const messages = value.messages;
      if (!phoneNumberId || !Array.isArray(messages)) continue;
      for (const message of messages) {
        const record = asRecord(message);
        if (!record || record.type !== "text") continue;
        const from = textOf(record.from);
        const messageId = textOf(record.id);
        const text = textOf(asRecord(record.text)?.body).slice(0, 4000);
        if (!/^[0-9]{8,15}$/.test(from) || !messageId || !text) continue;
        found.push({ phoneNumberId, from, messageId, text });
      }
    }
  }
  return found;
}
