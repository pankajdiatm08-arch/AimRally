/**
 * Email via Resend. The fallback channel: always configure this one, even
 * before WhatsApp business verification clears, or session confirmations
 * have nowhere to go on a fresh signup.
 */
import type { ChannelProvider, NotificationMessage, NotificationTarget, SendResult } from "../types";

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const FROM_ADDRESS = process.env.NOTIFICATIONS_FROM_EMAIL ?? "notifications@mentorpool.in";

async function send(target: NotificationTarget, message: NotificationMessage): Promise<SendResult> {
  if (!target.email) return { ok: false, reason: "no_email_on_file" };
  if (!RESEND_API_KEY) return { ok: false, reason: "email_not_configured" };

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        ...(message.idempotencyKey ? { "Idempotency-Key": message.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        to: target.email,
        subject: message.subject,
        text: message.body,
      }),
    });
    if (!res.ok) return { ok: false, reason: `resend_api_${res.status}` };
    const payload = await res.json().catch(() => ({})) as { id?: unknown };
    return {
      ok: true,
      providerMessageId: typeof payload.id === "string" ? payload.id : undefined,
    };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "email_send_failed" };
  }
}

export const emailProvider: ChannelProvider = { channel: "email", send };
