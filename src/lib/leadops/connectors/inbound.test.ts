import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  importRowsToSignals,
  signedWebhookToSignals,
  telegramUpdateToSignals,
  verifyMetaSignature,
  verifySignedWebhook,
  verifyTelegramSecret,
  whatsappWebhookToSignals,
} from "./inbound";

const BODY = JSON.stringify({ hello: "world" });
const SECRET = "a-shared-secret-value";
const sign = (body: string, secret: string) =>
  createHmac("sha256", secret).update(body, "utf8").digest("hex");

describe("signature verification is the only gate these routes have", () => {
  it("accepts a correct Meta signature", () => {
    expect(verifyMetaSignature(BODY, `sha256=${sign(BODY, SECRET)}`, SECRET)).toBe(true);
  });

  it("refuses a signature over different bytes", () => {
    expect(verifyMetaSignature(`${BODY} `, `sha256=${sign(BODY, SECRET)}`, SECRET)).toBe(false);
  });

  it("refuses a signature made with a different secret", () => {
    expect(verifyMetaSignature(BODY, `sha256=${sign(BODY, "other")}`, SECRET)).toBe(false);
  });

  /**
   * ⚠️  FAIL CLOSED ON A MISSING SECRET (RULE 7). An unset environment
   *     variable must not mean "skip verification in development" — that
   *     is an open write endpoint into a database of other people's
   *     contact details, and it would be invisible until production.
   */
  it("refuses everything when the secret is not configured", () => {
    expect(verifyMetaSignature(BODY, `sha256=${sign(BODY, SECRET)}`, "")).toBe(false);
    expect(verifySignedWebhook(BODY, sign(BODY, SECRET), "")).toBe(false);
    expect(verifyTelegramSecret("anything", "")).toBe(false);
  });

  it("refuses a missing or malformed header instead of throwing", () => {
    expect(verifyMetaSignature(BODY, null, SECRET)).toBe(false);
    expect(verifyMetaSignature(BODY, "sha1=deadbeef", SECRET)).toBe(false);
    expect(verifySignedWebhook(BODY, null, SECRET)).toBe(false);
    expect(verifyTelegramSecret(null, SECRET)).toBe(false);
  });

  /**
   * ⚠️  `timingSafeEqual` THROWS ON A LENGTH MISMATCH RATHER THAN
   *     RETURNING FALSE. An unguarded call turns a forged signature of
   *     the wrong length into a 500, which tells an attacker something a
   *     401 does not — and takes the route down with it.
   */
  it("returns false, not an exception, for a wrong-length signature", () => {
    expect(() => verifyMetaSignature(BODY, "sha256=ab", SECRET)).not.toThrow();
    expect(verifyMetaSignature(BODY, "sha256=ab", SECRET)).toBe(false);
    expect(() => verifySignedWebhook(BODY, "zz", SECRET)).not.toThrow();
    expect(verifySignedWebhook(BODY, "zz", SECRET)).toBe(false);
  });

  it("accepts the generic signature with or without the sha256 prefix", () => {
    const sig = sign(BODY, SECRET);
    expect(verifySignedWebhook(BODY, sig, SECRET)).toBe(true);
    expect(verifySignedWebhook(BODY, `sha256=${sig}`, SECRET)).toBe(true);
  });

  it("compares the Telegram shared secret exactly", () => {
    expect(verifyTelegramSecret(SECRET, SECRET)).toBe(true);
    expect(verifyTelegramSecret(`${SECRET}x`, SECRET)).toBe(false);
    expect(verifyTelegramSecret(SECRET.toUpperCase(), SECRET)).toBe(false);
  });
});

describe("telegram — only what the Bot API actually delivered", () => {
  const update = {
    message: {
      message_id: 42,
      date: 1_767_225_600,
      chat: { id: -100123, title: "BPSC 2026", type: "supergroup" },
      from: { id: 777, username: "rahul", first_name: "Rahul", last_name: "S" },
      text: "Looking for a mentor for BPSC",
    },
  };

  it("turns a group message into one signal", () => {
    const [signal] = telegramUpdateToSignals(update);
    expect(signal?.platform).toBe("telegram");
    expect(signal?.accountId).toBe("777");
    expect(signal?.handle).toBe("@rahul");
    expect(signal?.text).toContain("BPSC");
  });

  it("records the handle as a public profile route, never a phone number", () => {
    const [signal] = telegramUpdateToSignals(update);
    expect(signal?.contacts).toHaveLength(1);
    expect(signal?.contacts?.[0]?.kind).toBe("telegram");
    expect(signal?.contacts?.[0]?.consentBasis).toBe("public_profile");
    expect(signal?.contacts?.some((c) => c.kind === "phone")).toBe(false);
  });

  it("ignores an update with no text", () => {
    expect(telegramUpdateToSignals({ message: { message_id: 1, chat: { id: 1 } } })).toEqual([]);
  });

  /**
   * A channel post has no `from`, so there is no person to hold a record
   * about. Creating a lead for one would be a lead with no subject.
   */
  it("ignores a post with no identifiable author", () => {
    expect(
      telegramUpdateToSignals({
        channel_post: { message_id: 2, chat: { id: 9 }, text: "hello", date: 1 },
      })
    ).toEqual([]);
  });

  it("ignores junk rather than throwing", () => {
    expect(telegramUpdateToSignals(null)).toEqual([]);
    expect(telegramUpdateToSignals({ message: "not an object" })).toEqual([]);
    expect(telegramUpdateToSignals([])).toEqual([]);
  });
});

describe("whatsapp — inbound to OUR number, which is a consented contact", () => {
  const body = {
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "555" },
              contacts: [{ wa_id: "919000000001", profile: { name: "Kavita" } }],
              messages: [
                {
                  id: "wamid.1",
                  from: "919000000001",
                  timestamp: "1767225600",
                  text: { body: "Can you help with BPSC?" },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  it("records the sender's number with basis they_messaged_us", () => {
    const [signal] = whatsappWebhookToSignals(body);
    expect(signal?.contacts?.[0]?.kind).toBe("whatsapp");
    expect(signal?.contacts?.[0]?.consentBasis).toBe("they_messaged_us");
    expect(signal?.displayName).toBe("Kavita");
  });

  it("ignores a status callback with no message", () => {
    expect(
      whatsappWebhookToSignals({ entry: [{ changes: [{ value: { statuses: [{}] } }] }] })
    ).toEqual([]);
  });

  it("ignores junk rather than throwing", () => {
    expect(whatsappWebhookToSignals(null)).toEqual([]);
    expect(whatsappWebhookToSignals({ entry: "no" })).toEqual([]);
  });
});

describe("the signed webhook trusts the SENDER, not the PAYLOAD", () => {
  /**
   * ⚠️  THE POINT OF THIS BLOCK. Whoever holds the secret could post a
   *     harvested phone list with `consentBasis: "they_told_us"` on every
   *     row and the signature would verify perfectly. The signature
   *     proves who sent it, not that it is honest — so the basis must be
   *     one of the four the model allows and a route without one is
   *     dropped.
   */
  it("drops a contact route with no consent basis", () => {
    const [signal] = signedWebhookToSignals("webhook", {
      externalId: "1",
      text: "hello",
      contacts: [{ kind: "phone", value: "+919000000001" }],
    });
    expect(signal?.contacts).toEqual([]);
  });

  it("drops a contact route claiming a basis that does not exist", () => {
    const [signal] = signedWebhookToSignals("webhook", {
      externalId: "1",
      text: "hello",
      contacts: [{ kind: "phone", value: "+919000000001", consentBasis: "we_found_it" }],
    });
    expect(signal?.contacts).toEqual([]);
  });

  it("drops a contact of a kind the model does not have", () => {
    const [signal] = signedWebhookToSignals("webhook", {
      externalId: "1",
      text: "hello",
      contacts: [{ kind: "aadhaar", value: "1234", consentBasis: "they_told_us" }],
    });
    expect(signal?.contacts).toEqual([]);
  });

  it("keeps a properly accounted route", () => {
    const [signal] = signedWebhookToSignals("webhook", {
      externalId: "1",
      text: "hello",
      contacts: [{ kind: "email", value: "a@example.org", consentBasis: "they_told_us" }],
    });
    expect(signal?.contacts).toHaveLength(1);
  });

  it("ignores a row with no id or no text", () => {
    expect(signedWebhookToSignals("webhook", { text: "hi" })).toEqual([]);
    expect(signedWebhookToSignals("webhook", { externalId: "1" })).toEqual([]);
  });

  it("keeps only scalar metadata, never a nested slice of a third-party payload", () => {
    const [signal] = signedWebhookToSignals("webhook", {
      externalId: "1",
      text: "hello",
      metadata: { ok: "yes", n: 3, nested: { secret: "no" }, list: [1, 2] },
    });
    expect(signal?.metadata).toEqual({ ok: "yes", n: 3 });
  });

  it("refuses a future observedAt, falling back to now", () => {
    const [signal] = signedWebhookToSignals("webhook", {
      externalId: "1",
      text: "hello",
      observedAt: "2099-01-01T00:00:00.000Z",
    });
    expect(Date.parse(signal!.observedAt)).toBeLessThanOrEqual(Date.now() + 1000);
  });
});

describe("an authorised export is never labelled as a direct gift", () => {
  /**
   * ⚠️  THE SUBJECT TOLD THE EXPORTER, NOT US. Labelling an imported
   *     email `they_told_us` would overstate what we hold, and the score
   *     weights the two differently for exactly that reason.
   */
  it("marks every route authorised_export", () => {
    const [signal] = importRowsToSignals("import", [
      {
        externalId: "row-1",
        observedAt: "2026-09-01T00:00:00.000Z",
        text: "Attended the BPSC webinar",
        email: "a@example.org",
        phone: "+919000000001",
        website: "https://example.org",
      },
    ]);
    expect(signal?.contacts?.length).toBe(3);
    for (const c of signal!.contacts!) {
      expect(c.consentBasis).toBe("authorised_export");
    }
  });

  it("skips a row with no id or no text rather than importing a blank person", () => {
    expect(
      importRowsToSignals("import", [
        { externalId: "", observedAt: "2026-09-01T00:00:00.000Z", text: "x" },
        { externalId: "a", observedAt: "2026-09-01T00:00:00.000Z", text: "" },
      ])
    ).toEqual([]);
  });
});
