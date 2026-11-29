import { fail, failFromError, ok } from "@/lib/api/response";
import { serviceStore } from "@/lib/db";
import {
  signedWebhookToSignals,
  telegramUpdateToSignals,
  verifyMetaSignature,
  verifySignedWebhook,
  verifyTelegramSecret,
  whatsappWebhookToSignals,
} from "@/lib/leadops/connectors/inbound";
import { ingestPushedSignals } from "@/lib/leadops/service";
import type {
  LeadAuthMode,
  LeadConnectorKind,
  LeadPersona,
  LeadPlatform,
  LeadSourceConfig,
  RawSignal,
} from "@/lib/leadops/types";
import { signedWebhookPayloadSchema } from "@/lib/leadops/validation";

export const dynamic = "force-dynamic";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  INBOUND WEBHOOKS — TELEGRAM BOT, WHATSAPP BUSINESS, SIGNED GENERIC
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THERE IS NO SESSION HERE, SO THE SIGNATURE IS THE ONLY GATE.
 *
 *      These run through `serviceStore()` — there is no user to scope
 *      to, which is exactly the case that variant exists for. That means
 *      the HMAC check below is not defence in depth; it IS the
 *      authentication. A route that forgets it is an open write endpoint
 *      into a database of other people's contact details.
 *
 *  ⚠️  IT FAILS CLOSED ON A MISSING SECRET (RULE 7). An unset
 *      environment variable answers 401, never "skip verification in
 *      development" — the `campaign-sweep` cron makes the same choice
 *      for the same reason.
 *
 *  ⚠️  WHAT IS DELIBERATELY ABSENT: any route that accepts an exported
 *      WhatsApp GROUP transcript. A member of a group did not give us
 *      their number; they gave it to the group. The only WhatsApp source
 *      here is a message somebody chose to send to our business number,
 *      which is why its consent basis is `they_messaged_us`.
 * ═══════════════════════════════════════════════════════════════════════
 */

const CHANNELS = ["telegram", "whatsapp", "generic"] as const;
type Channel = (typeof CHANNELS)[number];

function isChannel(v: string): v is Channel {
  return (CHANNELS as readonly string[]).includes(v);
}

/** Meta verifies a WhatsApp subscription with a GET handshake. */
export async function GET(request: Request, context: { params: Promise<{ channel: string }> }) {
  const { channel } = await context.params;
  if (channel !== "whatsapp") return fail("NOT_FOUND", "Not found.", 404);

  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN ?? "";
  if (!verifyToken) return fail("WEBHOOK_SIGNATURE_INVALID", "That request could not be verified.", 401);

  const url = new URL(request.url);
  if (
    url.searchParams.get("hub.mode") === "subscribe" &&
    url.searchParams.get("hub.verify_token") === verifyToken
  ) {
    // Meta wants the challenge echoed as bare text, not as our envelope.
    return new Response(url.searchParams.get("hub.challenge") ?? "", {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
  }
  return fail("WEBHOOK_SIGNATURE_INVALID", "That request could not be verified.", 401);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ channel: string; sourceId: string }> }
) {
  const { channel, sourceId } = await context.params;
  if (!isChannel(channel)) return fail("NOT_FOUND", "Not found.", 404);

  // Read the body ONCE, as text. An HMAC is over the exact bytes sent,
  // so `await request.json()` first and then re-serialising would verify
  // a different string than the sender signed.
  const raw = await request.text();

  const data = serviceStore();

  let source: LeadSourceConfig | null = null;
  try {
    const { sources } = await data.leadops.sources();
    const found = sources.find((s) => s.id === sourceId);
    if (found) {
      source = {
        id: found.id,
        platform: found.platform as LeadPlatform,
        connector: found.connector as LeadConnectorKind,
        authMode: found.authMode as LeadAuthMode,
        label: found.label,
        personaHint: found.personaHint as LeadPersona,
        enabled: found.enabled,
        config: found.config,
        secretRef: null,
        cursorToken: found.cursorToken,
      };
    }
  } catch (e) {
    return failFromError(e);
  }

  /**
   * ⚠️  SIGNATURE FIRST, EXISTENCE SECOND — AND BOTH ANSWER THE SAME
   *     STATUS. Checking "is this a real source id" before verifying the
   *     signature turns the endpoint into an oracle for enumerating
   *     source ids. An unverified caller learns nothing either way.
   */
  const verified = verifyFor(channel, raw, request);
  if (!verified || !source) {
    return fail("WEBHOOK_SIGNATURE_INVALID", "That request could not be verified.", 401);
  }

  // The per-source kill switch applies to pushed traffic too. A disabled
  // source accepts nothing, which is what makes it a real switch rather
  // than a filter on the console.
  if (!source.enabled) {
    return fail("SOURCE_DISABLED", "That source is not approved to run.", 409);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw) as unknown;
  } catch {
    return fail("VALIDATION_FAILED", "Body is not JSON.", 422);
  }

  let signals: RawSignal[];
  if (channel === "telegram") {
    signals = telegramUpdateToSignals(payload);
  } else if (channel === "whatsapp") {
    signals = whatsappWebhookToSignals(payload);
  } else {
    const parsed = signedWebhookPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      // 200, not 422. A generic sender that retries forever on a bad row
      // is worse than a dropped row, and the count is recorded on the run.
      return ok({ accepted: 0, rejected: 1 });
    }
    signals = signedWebhookToSignals(source.platform, parsed.data);
  }

  if (!signals.length) return ok({ accepted: 0 });

  try {
    const outcome = await ingestPushedSignals(
      data,
      source,
      source.personaHint,
      signals,
      `Inbound ${channel} webhook for ${source.label}`,
      /**
       * ⚠️  NULL, DELIBERATELY, AND IT IS THE HONEST VALUE HERE (218).
       *
       *     Every other LeadOps write now carries the gate-verified
       *     `/sales` operator into `audit_log.actor_label`. There is no
       *     operator on this path: the only thing authenticated is the
       *     HMAC over the body, so nobody was at a keyboard. Inventing a
       *     label like "webhook" would put a name-shaped string in a
       *     column whose comment says it is a verified operator NAME, and
       *     an unattributed row that says so is better than an attributed
       *     row that is wrong. The channel and source are on the run and
       *     on the activity rows, which is where provenance belongs.
       */
      null
    );
    return ok({
      accepted: outcome.inserted,
      skipped: outcome.skipped,
      merged: outcome.merged,
    });
  } catch (e) {
    return failFromError(e);
  }
}

function verifyFor(channel: Channel, raw: string, request: Request): boolean {
  if (channel === "telegram") {
    const expected = process.env.TELEGRAM_BOT_SECRET ?? "";
    return verifyTelegramSecret(
      request.headers.get("x-telegram-bot-api-secret-token"),
      expected
    );
  }
  if (channel === "whatsapp") {
    const secret = process.env.WHATSAPP_APP_SECRET ?? "";
    return verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"), secret);
  }
  const secret = process.env.LEADOPS_WEBHOOK_SECRET ?? "";
  return verifySignedWebhook(raw, request.headers.get("x-leadops-signature"), secret);
}
