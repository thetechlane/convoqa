import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secret";
import { readInboundWhatsapp } from "@/lib/whatsapp/payload";
import { verifyWhatsappSignature } from "@/lib/whatsapp/sign";

const KEY = Buffer.alloc(32, 7).toString("base64");

describe("token encryption", () => {
  afterEach(() => {
    delete process.env.TOKEN_ENCRYPTION_KEY;
  });

  it("round-trips a token and rejects a bad key", () => {
    process.env.TOKEN_ENCRYPTION_KEY = KEY;
    const stored = encryptSecret("EAAG-secret-token");
    expect(stored.ciphertext).not.toContain("EAAG-secret-token");
    expect(decryptSecret(stored.ciphertext, stored.iv)).toBe("EAAG-secret-token");
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(16, 1).toString("base64");
    expect(() => encryptSecret("another")).toThrow("TOKEN_ENCRYPTION_KEY must be 32 bytes of base64.");
  });
});

describe("whatsapp signature", () => {
  it("accepts the sha256 prefix and rejects a mismatch", () => {
    const body = '{"object":"whatsapp_business_account"}';
    const secret = "app-secret";
    const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    expect(verifyWhatsappSignature(body, signature, secret)).toBe(true);
    expect(verifyWhatsappSignature(body, signature.slice(0, -1), secret)).toBe(false);
    expect(verifyWhatsappSignature(body, null, secret)).toBe(false);
    expect(verifyWhatsappSignature(body, signature, "")).toBe(false);
  });

  it("reads text messages and skips statuses", () => {
    const messages = readInboundWhatsapp({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: "123456" },
                statuses: [{ id: "wamid.status", status: "sent" }],
                messages: [
                  { from: "15551212", id: "wamid.1", type: "text", text: { body: "Hello" } },
                  { from: "15551212", id: "wamid.2", type: "image" },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(messages).toEqual([
      { phoneNumberId: "123456", from: "15551212", messageId: "wamid.1", text: "Hello" },
    ]);
  });
});
