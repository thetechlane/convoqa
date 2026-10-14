import { z } from "zod";

export type LeadFieldType = "text" | "email" | "tel";

export type LeadField = {
  key: string;
  label: string;
  type: LeadFieldType;
  required: boolean;
};

export const DEFAULT_LEAD_FIELDS: LeadField[] = [
  { key: "name", label: "Name", type: "text", required: true },
  { key: "email", label: "Email", type: "email", required: true },
  { key: "phone", label: "Phone", type: "tel", required: false },
];

const KEYS = new Set(["name", "email", "phone"]);

export function readLeadFields(value: unknown): LeadField[] {
  if (!Array.isArray(value)) return DEFAULT_LEAD_FIELDS;
  const fields: LeadField[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as { key?: unknown; label?: unknown; type?: unknown; required?: unknown };
    const key = typeof record.key === "string" ? record.key.trim() : "";
    const label = typeof record.label === "string" ? record.label.trim() : "";
    const type = record.type === "email" || record.type === "tel" || record.type === "text" ? record.type : "text";
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(key) || !label || label.length > 40) continue;
    fields.push({
      key,
      label: label.slice(0, 40),
      type: KEYS.has(key) ? (key === "email" ? "email" : key === "phone" ? "tel" : "text") : type,
      required: key === "name" || key === "email" ? true : record.required === true,
    });
    if (fields.length >= 8) break;
  }
  const withContact = [...fields];
  if (!withContact.some((field) => field.key === "name")) withContact.unshift(DEFAULT_LEAD_FIELDS[0]);
  if (!withContact.some((field) => field.key === "email")) {
    const nameIndex = withContact.findIndex((field) => field.key === "name");
    withContact.splice(nameIndex + 1, 0, DEFAULT_LEAD_FIELDS[1]);
  }
  return withContact.slice(0, 8);
}

export type LeadFieldDraft = {
  key: string;
  label: string;
  type: string;
  required: boolean;
};

/** Name and email stay required. Empty extra rows are ignored. */
export function readLeadFieldDraft(rows: readonly LeadFieldDraft[]): { fields: LeadField[] } | { error: string } {
  const fields: LeadField[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.key.trim();
    const label = row.label.trim();
    if (!key && !label) continue;
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(key)) {
      return { error: "Field keys use a lower-case letter, then letters, numbers, or underscores." };
    }
    if (!label || label.length > 40) return { error: "Each field label needs 1 to 40 characters." };
    if (seen.has(key)) return { error: "Each field key can be used once." };
    seen.add(key);
    const locked = key === "name" || key === "email" || key === "phone";
    const type: LeadFieldType =
      key === "email" ? "email" : key === "phone" ? "tel" : locked ? "text" : row.type === "tel" || row.type === "email" ? row.type : "text";
    fields.push({
      key,
      label: label.slice(0, 40),
      type,
      required: key === "name" || key === "email" ? true : row.required,
    });
  }
  const reserved = (seen.has("name") ? 0 : 1) + (seen.has("email") ? 0 : 1);
  if (fields.length + reserved > 8) return { error: "Use at most 8 fields." };
  return { fields: readLeadFields(fields) };
}

export type ParsedLead = {
  name: string | null;
  email: string | null;
  phone: string | null;
  custom: Record<string, string>;
};

export function parseLeadSubmission(fields: readonly LeadField[], values: unknown): ParsedLead | { error: string } {
  const record = values && typeof values === "object" ? (values as Record<string, unknown>) : {};
  const custom: Record<string, string> = {};
  let name: string | null = null;
  let email: string | null = null;
  let phone: string | null = null;

  for (const field of fields) {
    const value = record[field.key];
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) {
      if (field.required) return { error: `Enter ${field.label.toLowerCase()}.` };
      continue;
    }
    if (field.type === "email" || field.key === "email") {
      const parsed = z.email().safeParse(raw);
      if (!parsed.success) return { error: "Enter a valid email address." };
      email = parsed.data.toLowerCase();
      continue;
    }
    if (field.key === "name") {
      if (raw.length > 120) return { error: "Name is too long." };
      name = raw;
      continue;
    }
    if (field.key === "phone") {
      if (raw.length > 40) return { error: "Phone is too long." };
      phone = raw;
      continue;
    }
    if (raw.length > 500) return { error: `${field.label} is too long.` };
    custom[field.key] = raw;
  }

  return { name, email, phone, custom };
}
