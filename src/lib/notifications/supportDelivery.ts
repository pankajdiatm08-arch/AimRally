import { DataError, store } from "@/lib/db";
import { sendGuestReplyEmail } from "./guestEmail";

const RETRY_AFTER_SECONDS = 15 * 60;
const EXPECTED_BEGIN_REFUSALS = new Set([
  "EMAIL_IN_FLIGHT",
  "RATE_LIMITED",
  "CONFLICT",
  "SCOPE_REQUIRED",
  "FORBIDDEN",
  "UNAUTHENTICATED",
  "NOT_FOUND",
]);

export type GuestSupportDeliveryInput = {
  messageId: string;
  guestEmail: string;
  guestName: string | null;
  subject: string;
  body: string;
  /**
   * Attempt number already persisted on the message when a retry starts.
   * Used only if the begin-RPC is temporarily unavailable, so the provider
   * idempotency key remains the same as the durable attempt we are retrying.
   */
  fallbackAttemptCount?: number;
};

/**
 * Send a guest support reply without coupling the durable staff message to
 * the outbound provider call.
 *
 * `beginEmailDelivery` is the normal path: it serialises retries and returns
 * an attempt number used in Resend's idempotency key. A transient bookkeeping
 * failure still does not suppress the email — the send falls back to the
 * caller's durable attempt number (or 1 for a first reply) and then retries
 * the bookkeeping write. Repeating the same request uses the same provider
 * key, so a lost response does not create a second email.
 */
export async function deliverGuestSupportReply(input: GuestSupportDeliveryInput): Promise<{
  ok: boolean;
  status: "accepted" | "failed";
  reason?: string;
  providerMessageId?: string;
}> {
  const support = store().support;
  let attemptCount = Math.max(1, input.fallbackAttemptCount ?? 1);
  let began = false;

  try {
    ({ attemptCount } = await support.beginEmailDelivery(input.messageId));
    began = true;
  } catch (error) {
    // These are deliberate duplicate/rate/permission refusals. Sending in
    // spite of them would bypass the exact control the RPC exists to provide.
    if (error instanceof DataError && EXPECTED_BEGIN_REFUSALS.has(error.code)) {
      throw error;
    }
    // A database/status-write outage must not erase a staff reply or make the
    // guest wait for the operator to notice. Use a stable fallback key and try
    // to attach the outcome again after the provider call.
    console.error(`[support] could not begin email bookkeeping for ${input.messageId}`, error);
  }

  let result: Awaited<ReturnType<typeof sendGuestReplyEmail>>;
  try {
    result = await sendGuestReplyEmail({
      guestEmail: input.guestEmail,
      guestName: input.guestName,
      subject: input.subject,
      body: input.body,
      messageId: input.messageId,
      attemptCount,
    });
  } catch (error) {
    result = {
      ok: false,
      reason: error instanceof Error ? error.message : "email_send_failed",
    };
  }

  // If the first bookkeeping call failed transiently, retry it now. This
  // usually repairs the row before the outcome write; the provider request
  // remains idempotent because both calls use the same attempt number.
  if (!began) {
    try {
      ({ attemptCount } = await support.beginEmailDelivery(input.messageId));
      began = true;
    } catch (error) {
      console.error(`[support] email sent/attempted but bookkeeping is still unavailable for ${input.messageId}`, error);
    }
  }

  if (result.ok) {
    if (began) {
      try {
        await support.setEmailDelivery(input.messageId, "accepted", {
          providerMessageId: result.providerMessageId ?? null,
        });
      } catch (error) {
        console.error(`[support] email was accepted but status could not be recorded for ${input.messageId}`, error);
      }
    }
    return {
      ok: true,
      status: "accepted",
      providerMessageId: result.providerMessageId,
    };
  }

  if (began) {
    try {
      await support.setEmailDelivery(input.messageId, "failed", {
        error: result.reason ?? "unknown",
        providerMessageId: result.providerMessageId ?? null,
        retryAfterSeconds: RETRY_AFTER_SECONDS,
      });
    } catch (error) {
      console.error(`[support] email failed and status could not be recorded for ${input.messageId}`, error);
    }
  }
  return {
    ok: false,
    status: "failed",
    reason: result.reason ?? "unknown",
    providerMessageId: result.providerMessageId,
  };
}
