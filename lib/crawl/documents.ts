import "server-only";
import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import { BODY_CHAR_LIMIT } from "@/lib/crawl/constants";

function clip(value: string) {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return "";
  return trimmed.length > BODY_CHAR_LIMIT ? trimmed.slice(0, BODY_CHAR_LIMIT) : trimmed;
}

export async function extractDocx(data: Uint8Array) {
  const result = await mammoth.extractRawText({ buffer: Buffer.from(data) });
  return clip(result.value);
}

export async function extractPdf(data: Uint8Array) {
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: true });
  return clip(text);
}
