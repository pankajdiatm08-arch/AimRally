/**
 * WhatsApp Business Cloud API. A plain fetch call to Meta's HTTP API, not
 * the Supabase SDK, so this file sits outside the portability seams.
 *
 * Business verification has a days-to-weeks lead time (docs/architecture-
 * round2.md ADR-015) - until WHATSAPP_TOKEN is set, every send fails
 * closed and the caller falls back to email, which is the documented M1
 * fallback if approval isn't through in time.
 */
import type { ChannelProvider, NotificationMessage, NotificationTarget, SendResult } from "../types";

const WHATSAPP_TOKEN = process.env.WHATSAPP_TOKEN;
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID;

async function send(target: NotificationTarget, message: NotificationMessage): Promise<SendResult> {
  if (!target.phone) return { ok: false, reason: "no_verified_phone" };
  if (!WHATSAPP_TOKEN || !WHATSAPP_PHONE_NUMBER_ID) {
    return { ok: false, reason: "whatsapp_not_configured" };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/v20.0/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${WHATSAPP_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: target.phone,
          type: "text",
          text: { body: `${message.subject}\n\n${message.body}` },
        }),
      }
    );
    if (!res.ok) return { ok: false, reason: `whatsapp_api_${res.status}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "whatsapp_send_failed" };
  }
}

export const whatsappProvider: ChannelProvider = { channel: "whatsapp", send };
