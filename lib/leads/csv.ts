/** Prefix formula characters so a spreadsheet does not execute a cell. */
export function csvCell(value: unknown) {
  const text = value == null ? "" : String(value).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const guarded = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
  if (/[",\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]) {
  const lines = [headers.map((header) => csvCell(header)).join(",")];
  for (const row of rows) lines.push(row.map((cell) => csvCell(cell)).join(","));
  return `${lines.join("\r\n")}\r\n`;
}

export function leadExportName(botName: string) {
  const cleaned = botName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `convoqa-leads-${cleaned || "bot"}.csv`;
}
