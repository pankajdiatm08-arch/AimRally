/**
 * ═══════════════════════════════════════════════════════════════════════
 *  INBOUND CONNECTORS — TELEGRAM BOT, WHATSAPP BUSINESS, SIGNED WEBHOOK
 * ═══════════════════════════════════════════════════════════════════════
 *  These three are PUSHED to us, so they are not `LeadConnector`s: there
 *  is nothing to pull. Each is a pure translator from a verified payload
 *  to `RawSignal[]`, which is what makes them unit-testable without a
 *  network — and the signature verification lives here too, beside the
 *  translation it protects.
 *
 *  ⚠️  A WHATSAPP GROUP EXPORT IS NOT A SOURCE, AND THERE IS NO PARSER
 *      FOR ONE.
 *
 *      An earlier design proposed reading an exported group transcript
 *      and harvesting every member's phone number. That is the clearest
 *      possible DPDP problem in this whole module: the members gave their
 *      number to a group, not to us, and none of them consented to
 *      anything. What IS here is the WhatsApp Business Cloud API inbound
 *      webhook — a message somebody chose to send to OUR business number,
 *      which is a consented contact by definition and is recorded as
 *      `they_messaged_us`.
 * ═══════════════════════════════════════════════════════════════════════
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { arr, at, isoFromString, isoFromUnixSeconds, isRecord, num, scalarMetadata, str } from "../external";
import { keepOnlyAccountedContacts } from "../normalise";
import type { ConsentBasis, ContactKind, ContactPoint, LeadPlatform, RawSignal } from "../types";
import { CONSENT_BASES, CONTACT_KINDS } from "../types";

/**
 * Constant-time compare of two hex digests.
 *
 * ⚠️  LENGTH IS CHECKED BEFORE `timingSafeEqual`, WHICH THROWS ON A
 *     LENGTH MISMATCH RATHER THAN RETURNING FALSE. An unguarded call
 *     turns a forged signature of the wrong length into a 500, which
 *     tells an attacker something a 401 does not.
 */
function hexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let bufA: Buffer;
  let bufB: Buffer;
  try {
    bufA = Buffer.from(a, "hex");
    bufB = Buffer.from(b, "hex");
  } catch {
    return false;
  }
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/** Constant-time compare of two shared secrets (not hex). */
function secretEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

// ── Telegram ──────────────────────────────────────────────────────────

/**
 * Telegram delivers a shared secret in a header, not an HMAC, so this is
 * a token comparison. It is still constant-time.
 */
export function verifyTelegramSecret(header: string | null, expected: string): boolean {
  if (!header || !expected) return false;
  return secretEqual(header, expected);
}

/**
 * One Telegram update to signals.
 *
 * ⚠️  ONLY WHAT THE BOT API ACTUALLY DELIVERED. With privacy mode on — the
 *     default, and the right setting — a group bot receives commands and
 *     replies to itself, not every message in the room. This translator
 *     does not and cannot reach further than that, which is the whole
 *     reason a bot legitimately added by a group admin is defensible
 *     where an exported transcript is not.
 */
export function telegramUpdateToSignals(update: unknown): RawSignal[] {
  const msg =
    at(update, "message") ??
    at(update, "channel_post") ??
    at(update, "edited_message") ??
    at(update, "edited_channel_post");

  const messageId = num(at(msg, "message_id"));
  const text = str(at(msg, "text")) ?? str(at(msg, "caption"));
  const chatId = num(at(msg, "chat", "id")) ?? str(at(msg, "chat", "id"));
  if (messageId === undefined || !text || chatId === undefined) return [];

  const username = str(at(msg, "from", "username"));
  const first = str(at(msg, "from", "first_name"));
  const last = str(at(msg, "from", "last_name"));
  const fromId = num(at(msg, "from", "id"));

  // No `from.id` means a channel post with no identifiable author. There
  // is no person to hold a record about, so there is no lead.
  if (fromId === undefined) return [];

  const displayName = [first, last].filter(Boolean).join(" ");

  return [
    {
      externalId: `telegram:${String(chatId)}:${messageId}`,
      platform: "telegram",
      accountId: String(fromId),
      ...(displayName ? { displayName } : {}),
      ...(username ? { handle: `@${username}`, profileUrl: `https://t.me/${username}` } : {}),
      observedAt: isoFromUnixSeconds(at(msg, "date"), new Date().toISOString()),
      text,
      contacts: username
        ? [{ kind: "telegram", value: `https://t.me/${username}`, consentBasis: "public_profile" }]
        : [],
      metadata: {
        chatId: String(chatId),
        chatTitle: str(at(msg, "chat", "title")) ?? "",
        chatType: str(at(msg, "chat", "type")) ?? "",
      },
    },
  ];
}

// ── WhatsApp Business Cloud ───────────────────────────────────────────

export function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string
): boolean {
  if (!signatureHeader?.startsWith("sha256=") || !appSecret) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  return hexEqual(signatureHeader.slice("sha256=".length), expected);
}

/**
 * Inbound messages to OUR business number.
 *
 * The sender's number is recorded with basis `they_messaged_us`, which is
 * the strongest basis in the model and the only one that is true by
 * construction: they typed our number in and pressed send.
 */
export function whatsappWebhookToSignals(body: unknown): RawSignal[] {
  const out: RawSignal[] = [];
  const now = new Date().toISOString();

  for (const entry of arr(at(body, "entry"))) {
    for (const change of arr(at(entry, "changes"))) {
      const value = at(change, "value");

      const names = new Map<string, string>();
      for (const c of arr(at(value, "contacts"))) {
        const waId = str(at(c, "wa_id"));
        const name = str(at(c, "profile", "name"));
        if (waId && name) names.set(waId, name);
      }

      for (const m of arr(at(value, "messages"))) {
        const id = str(at(m, "id"));
        const from = str(at(m, "from"));
        const text =
          str(at(m, "text", "body")) ??
          str(at(m, "button", "text")) ??
          str(at(m, "interactive", "button_reply", "title")) ??
          str(at(m, "interactive", "list_reply", "title"));
        if (!id || !from || !text) continue;

        const name = names.get(from);
        out.push({
          externalId: id,
          platform: "whatsapp",
          accountId: from,
          ...(name ? { displayName: name } : {}),
          handle: from,
          observedAt: isoFromUnixSeconds(at(m, "timestamp"), now),
          text,
          contacts: [
            // Basis is `they_messaged_us` and nothing else: this number
            // reached our business line on its owner's initiative.
            { kind: "whatsapp", value: from, consentBasis: "they_messaged_us" },
          ],
          metadata: {
            phoneNumberId: str(at(value, "metadata", "phone_number_id")) ?? "",
          },
        });
      }
    }
  }
  return out;
}

// ── Generic signed webhook ────────────────────────────────────────────

export function verifySignedWebhook(
  rawBody: string,
  signature: string | null,
  secret: string
): boolean {
  if (!signature || !secret) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  return hexEqual(signature.replace(/^sha256=/, ""), expected);
}

const isContactKind = (v: string): v is ContactKind =>
  (CONTACT_KINDS as readonly string[]).includes(v);
const isConsentBasis = (v: string): v is ConsentBasis =>
  (CONSENT_BASES as readonly string[]).includes(v);

/**
 * The contract a future integration maps itself onto.
 *
 * ⚠️  A CALLER CANNOT INVENT A CONSENT BASIS. The basis must be one of
 *     the four the model allows, and a contact route without one is
 *     dropped here as well as at the database. A signed webhook is a
 *     TRUSTED SENDER, not a trusted PAYLOAD: whoever holds the secret
 *     could otherwise post a harvested phone list with
 *     `consentBasis: "they_told_us"` on every row, and the signature
 *     would verify perfectly.
 */
export function signedWebhookToSignals(platform: LeadPlatform, payload: unknown): RawSignal[] {
  const rows = Array.isArray(payload) ? payload : [payload];
  const now = new Date().toISOString();
  const out: RawSignal[] = [];

  for (const row of rows) {
    const externalId = str(at(row, "externalId"));
    const accountId = str(at(row, "accountId")) ?? externalId;
    const text = str(at(row, "text"));
    if (!externalId || !accountId || !text) continue;

    const contacts: ContactPoint[] = [];
    for (const c of arr(at(row, "contacts"))) {
      const kind = str(at(c, "kind"));
      const value = str(at(c, "value"));
      const basis = str(at(c, "consentBasis"));
      if (!kind || !value || !basis) continue;
      if (!isContactKind(kind) || !isConsentBasis(basis)) continue;
      const sourceUrl = str(at(c, "sourceUrl"));
      contacts.push({ kind, value, consentBasis: basis, ...(sourceUrl ? { sourceUrl } : {}) });
    }

    const meta = at(row, "metadata");

    out.push({
      externalId,
      platform,
      accountId,
      ...(str(at(row, "displayName")) ? { displayName: str(at(row, "displayName"))! } : {}),
      ...(str(at(row, "handle")) ? { handle: str(at(row, "handle"))! } : {}),
      ...(str(at(row, "profileUrl")) ? { profileUrl: str(at(row, "profileUrl"))! } : {}),
      observedAt: isoFromString(at(row, "observedAt"), now),
      text,
      ...(str(at(row, "url")) ? { url: str(at(row, "url"))! } : {}),
      contacts: keepOnlyAccountedContacts(contacts),
      metadata: isRecord(meta) ? scalarMetadata(meta) : {},
    });
  }
  return out;
}

// ── Authorised export (CSV / partner list) ────────────────────────────

export type ImportRow = {
  externalId: string;
  name?: string;
  handle?: string;
  profileUrl?: string;
  observedAt: string;
  text: string;
  email?: string;
  phone?: string;
  website?: string;
};

/**
 * An authorised export.
 *
 * ⚠️  EVERY ROUTE IN AN IMPORT IS `authorised_export`, NEVER
 *     `they_told_us`. The subject told the EXPORTER, who was authorised
 *     to pass it on — a materially weaker basis than telling us
 *     directly, and the score weights it lower for exactly that reason.
 *     Labelling it `they_told_us` would overstate what we hold.
 *
 *     The operator's own account of what authorises the export lives in
 *     `lead_sources.authorisation_note`, which 215 makes mandatory and at
 *     least twenty characters long. "We had a spreadsheet" does not fit
 *     in that field without somebody having to type it out.
 */
export function importRowsToSignals(platform: LeadPlatform, rows: ReadonlyArray<ImportRow>): RawSignal[] {
  const now = new Date().toISOString();
  return rows
    .filter((r) => r.externalId && r.text)
    .map((r) => ({
      externalId: r.externalId,
      platform,
      accountId: r.externalId,
      ...(r.name ? { displayName: r.name } : {}),
      ...(r.handle ? { handle: r.handle } : {}),
      ...(r.profileUrl ? { profileUrl: r.profileUrl } : {}),
      observedAt: isoFromString(r.observedAt, now),
      text: r.text,
      contacts: keepOnlyAccountedContacts([
        r.email ? { kind: "email", value: r.email, consentBasis: "authorised_export" } : undefined,
        r.phone ? { kind: "phone", value: r.phone, consentBasis: "authorised_export" } : undefined,
        r.website ? { kind: "website", value: r.website, consentBasis: "authorised_export" } : undefined,
        r.profileUrl ? { kind: "profile", value: r.profileUrl, consentBasis: "authorised_export" } : undefined,
      ].filter((c): c is ContactPoint => c !== undefined)),
      metadata: { imported: true },
    }));
}
