import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { csvCell, leadExportName, toCsv } from "@/lib/leads/csv";
import { parseLeadSubmission, readLeadFieldDraft, readLeadFields } from "@/lib/leads/fields";
import { acceptLeadTrigger, decideLeadTrigger, matchesIntent, parseKeywords } from "@/lib/leads/trigger";
import { hostFromHeader, originAllowed, parseDomainList } from "@/lib/widget/allowlist";
import { readAvatar, readWebhookUrl } from "@/lib/widget/appearance";
import { installSnippet } from "@/lib/widget/snippet";
import { signWidgetToken, verifyWidgetToken, widgetTokenExpiry } from "@/lib/widget/token";
import { readVisitorToken } from "@/lib/widget/visitor";

const secret = "test-secret";

describe("lead triggers", () => {
  it("matches a keyword as its own word", () => {
    expect(matchesIntent("I want to book a demo", ["book"])).toBe(true);
    expect(matchesIntent("Need a booking", ["booking"])).toBe(true);
    expect(matchesIntent("See us on facebook", ["book"])).toBe(false);
    expect(matchesIntent("That is priceless", ["price"])).toBe(false);
  });

  it("asks for a limit lead even when capture is off", () => {
    expect(
      decideLeadTrigger({
        leadCaptureEnabled: false,
        alreadyCaptured: false,
        limited: true,
        fallback: true,
        prompted: false,
        userMessageCount: 1,
        leadAfterMessages: 3,
        message: "hello",
        keywords: [],
      }),
    ).toBe("limit");
  });

  it("does not ask again after a lead, and skips after-n once prompted", () => {
    const base = {
      leadCaptureEnabled: true,
      alreadyCaptured: false,
      limited: false,
      fallback: false,
      prompted: false,
      userMessageCount: 3,
      leadAfterMessages: 3,
      message: "hello",
      keywords: ["pricing"],
    };
    expect(decideLeadTrigger({ ...base, alreadyCaptured: true, limited: true })).toBeNull();
    expect(decideLeadTrigger({ ...base, fallback: true, message: "what is pricing" })).toBe("fallback");
    expect(decideLeadTrigger({ ...base, message: "what is pricing" })).toBe("intent");
    expect(decideLeadTrigger(base)).toBe("after_n");
    expect(decideLeadTrigger({ ...base, prompted: true })).toBeNull();
    expect(decideLeadTrigger({ ...base, leadCaptureEnabled: false })).toBeNull();
  });

  it("accepts a claimed trigger only when the conversation matches", () => {
    const input = {
      claimed: "intent",
      leadCaptureEnabled: true,
      atCap: false,
      userMessageCount: 1,
      leadAfterMessages: 3,
      latestUser: "book a demo",
      latestAssistant: "Sure.",
      fallback: "I do not know that yet.",
      keywords: ["book"],
    };
    expect(acceptLeadTrigger(input)).toBe(true);
    expect(acceptLeadTrigger({ ...input, claimed: "limit", atCap: false })).toEqual({
      error: "That contact form is not available.",
    });
    expect(acceptLeadTrigger({ ...input, claimed: "limit", atCap: true, leadCaptureEnabled: false })).toBe(true);
    expect(acceptLeadTrigger({ ...input, claimed: "fallback", latestAssistant: "I do not know that yet." })).toBe(true);
    expect(acceptLeadTrigger({ ...input, claimed: "manual" })).toEqual({
      error: "That contact form is not available.",
    });
  });

  it("parses fields and submissions", () => {
    expect(readLeadFields([{ key: "company", label: "Company", type: "text", required: false }]).map((field) => field.key)).toEqual([
      "name",
      "email",
      "company",
    ]);
    const draft = readLeadFieldDraft([
      { key: "name", label: "Name", type: "text", required: true },
      { key: "email", label: "Email", type: "email", required: true },
      { key: "Company", label: "Company", type: "text", required: false },
    ]);
    expect(draft).toEqual({ error: "Field keys use a lower-case letter, then letters, numbers, or underscores." });
    const parsed = parseLeadSubmission(readLeadFields(null), {
      name: "Ada",
      email: "Ada@Example.com",
      phone: "",
    });
    expect(parsed).toEqual({ name: "Ada", email: "ada@example.com", phone: null, custom: {} });
    expect(parseKeywords("Pricing, pricing, book")).toEqual({ keywords: ["pricing", "book"] });
  });
});

describe("widget access", () => {
  it("allows an empty list, the app host, and an exact host", () => {
    expect(originAllowed({ originHost: null, allowlist: [], appHost: "app.example" })).toBe(true);
    expect(originAllowed({ originHost: null, allowlist: ["example.com"], appHost: "app.example" })).toBe(false);
    expect(originAllowed({ originHost: "www.app.example", allowlist: ["other.com"], appHost: "app.example" })).toBe(true);
    expect(originAllowed({ originHost: "example.com", allowlist: ["example.com"], appHost: "app.example" })).toBe(true);
    expect(originAllowed({ originHost: "shop.example.com", allowlist: ["example.com"], appHost: "app.example" })).toBe(false);
    expect(hostFromHeader("null")).toBeNull();
    expect(parseDomainList("https://www.Example.com/pricing, localhost")).toEqual({
      domains: ["example.com", "localhost"],
    });
    expect(parseDomainList("not a host")).toEqual({ error: '"not" is not a website address.' });
  });

  it("signs a short-lived token and rejects a bad one", () => {
    const now = 1_700_000_000_000;
    const token = signWidgetToken({ botId: "bot-1", originHost: "example.com", exp: widgetTokenExpiry(now) }, secret);
    expect(verifyWidgetToken(token, secret, now + 1000)).toEqual({
      botId: "bot-1",
      originHost: "example.com",
      exp: widgetTokenExpiry(now),
    });
    expect(verifyWidgetToken(token, "other-secret", now + 1000)).toBeNull();
    expect(verifyWidgetToken(token, secret, widgetTokenExpiry(now))).toBeNull();
    const far = signWidgetToken({ botId: "bot-1", originHost: "example.com", exp: now + 13 * 60 * 60 * 1000 }, secret);
    expect(verifyWidgetToken(far, secret, now)).toBeNull();
    expect(verifyWidgetToken(`${token}x`, secret, now)).toBeNull();
  });

  it("keeps the loader under 50KB and builds an install snippet", () => {
    const file = "public/widget.js";
    const size = statSync(file).size;
    const source = readFileSync(file, "utf8");
    expect(size).toBeGreaterThan(200);
    expect(size).toBeLessThan(50 * 1024);
    expect(source.includes("innerHTML")).toBe(false);
    expect(installSnippet("http://localhost:3000/", "11111111-1111-4111-8111-111111111111")).toBe(
      '<script src="http://localhost:3000/widget.js" data-bot-id="11111111-1111-4111-8111-111111111111" async></script>',
    );
    expect(readVisitorToken("short")).toBeNull();
    expect(readVisitorToken("a".repeat(32))).toBe("a".repeat(32));
  });

  it("escapes spreadsheet formulas", () => {
    expect(csvCell("=cmd")).toBe("'=cmd");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell("-1")).toBe("'-1");
    expect(csvCell("@sum")).toBe("'@sum");
    expect(toCsv(["name"], [["=Ada, Jr"]])).toBe("name\r\n\"'=Ada, Jr\"\r\n");
    expect(leadExportName("Ada's Clinic")).toBe("convoqa-leads-ada-s-clinic.csv");
    expect(readAvatar("http://example.com/a.png")).toBeNull();
    expect(readAvatar("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(readWebhookUrl("https://127.0.0.1/hook")).toBeNull();
    expect(readWebhookUrl("http://example.com/hook")).toBeNull();
    expect(readWebhookUrl("https://example.com/hook")).toBe("https://example.com/hook");
  });
});
