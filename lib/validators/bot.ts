import { z } from "zod";
import { normalizePageUrl } from "@/lib/crawl/url";

export const botNameSchema = z
  .string()
  .trim()
  .min(2, "Use at least 2 characters.")
  .max(80, "Use at most 80 characters.");

export const websiteUrlSchema = z
  .string()
  .trim()
  .min(1, "Enter a website address.")
  .max(2000, "That address is too long.")
  .refine((value) => normalizePageUrl(value) !== null, "Use a public http or https address.");

export const optionalWebsiteSchema = z
  .string()
  .trim()
  .max(2000, "That address is too long.")
  .refine(
    (value) => value.length === 0 || normalizePageUrl(value) !== null,
    "Use a public http or https address.",
  );

export const questionSchema = z
  .string()
  .trim()
  .min(1, "Enter a question.")
  .max(300, "Use at most 300 characters.");

export const answerSchema = z
  .string()
  .trim()
  .min(1, "Enter an answer.")
  .max(20_000, "Use at most 20,000 characters.");

export const botIdSchema = z.uuid("That bot was not found.");
export const sourceIdSchema = z.uuid("That source was not found.");

export const personaSchema = z
  .string()
  .trim()
  .max(2000, "Use at most 2,000 characters.");

export const toneSchema = z
  .string()
  .trim()
  .min(1, "Enter a tone.")
  .max(40, "Use at most 40 characters.");

export const welcomeMessageSchema = z
  .string()
  .trim()
  .min(1, "Enter a welcome message.")
  .max(500, "Use at most 500 characters.");

export const fallbackMessageSchema = z
  .string()
  .trim()
  .min(1, "Enter a fallback message.")
  .max(1000, "Use at most 1,000 characters.");

export const suggestedQuestionSchema = z
  .string()
  .trim()
  .min(1, "Enter a suggestion.")
  .max(200, "Use at most 200 characters.");

export const assistantSettingsSchema = z.object({
  persona: personaSchema,
  tone: toneSchema,
  welcomeMessage: welcomeMessageSchema,
  fallbackMessage: fallbackMessageSchema,
  suggestedQuestions: z
    .array(suggestedQuestionSchema)
    .max(4, "Use at most 4 suggestions."),
});

export const chatMessageSchema = z
  .string()
  .trim()
  .min(1, "Enter a message.")
  .max(2000, "Use at most 2,000 characters.");

export const conversationIdSchema = z.uuid("That conversation was not found.");

export function readSuggestedQuestions(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, 4);
}
