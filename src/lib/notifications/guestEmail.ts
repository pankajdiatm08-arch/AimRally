/**
 * The one reply channel a support guest actually has.
 *
 * ⚠️  `notify()` (service.ts) CANNOT BE REUSED HERE — it is keyed on a
 *     `userId` end to end: preferences, `notification_log`'s unique
 *     constraint, the bell. A guest conversation has none of that by
 *     design (`support_conversations.user_id is not null or
 *     guest_email is not null`), and a typed email is not proof of
 *     identity, so there is nowhere to log this against. This is a
 *     narrower, one-off send: render, mail, done — an external review's
 *     finding that this never actually happened was correct.
 *
 * Same DRY_RUN convention as the rest of notifications: logs instead of
 * sending until NOTIFICATIONS_DRY_RUN is turned off, so this is safe to
 * ship before RESEND_API_KEY exists.
 */
import { brand } from "@/config/brand";
import { emailProvider } from "./providers/email";
import { DRY_RUN } from "./service";

export async function sendGuestReplyEmail(input: {
  guestEmail: string;
  guestName: string | null;
  subject: string;
  body: string;
  messageId: string;
  attemptCount: number;
}): Promise<{ ok: boolean; reason?: string; providerMessageId?: string }> {
  const message = {
    subject: `Re: ${input.subject}`,
    idempotencyKey: `support-reply/${input.messageId}/attempt-${input.attemptCount}`,
    body:
      `Hi ${input.guestName ?? "there"},\n\n${input.body}\n\n` +
      `— ${brand.name} support\n\n` +
      "This reply was sent because you contacted us without an account. " +
      // ⚠️  PROMISES NOTHING THIS SYSTEM CANNOT DO — an external review's
      //     finding on the ORIGINAL copy, which claimed signing in with this
      //     email would show the full thread. Nothing links a guest
      //     conversation to an account by email match (a typed address is
      //     not proof of identity, the same reasoning the thread view's own
      //     404 rule relies on), so that promise could not be kept. This
      //     address has no inbound reply handling — the signed Resend webhook
      //     records delivery/bounce events, but it does not turn email replies
      //     into support messages. So "reply to this email" would still be a
      //     false promise. The one true statement is the contact form itself.
      "If you need to say more, use the contact form again with the same " +
      "email address.",
  };

  if (DRY_RUN) {
    console.info(
      `[notifications:dry-run] guest support reply → ${input.guestEmail}\n` +
      `  ${message.subject}\n  ${message.body}`
    );
    // Same convention as service.ts: dry run marks the log "sent" because
    // the row and the flow around it should behave exactly as they will in
    // prod — only the outbound provider call is skipped.
    return {
      ok: true,
      providerMessageId: `dry-run:${input.messageId}:attempt-${input.attemptCount}`,
    };
  }

  // A guest has no signed-in product role.
  const result = await emailProvider.send({ email: input.guestEmail, phone: null, activeRole: null }, message);
  if (!result.ok) {
    // ⚠️  NEVER THROWS. The admin's reply is already recorded — losing it
    //     because the outbound mail failed would be worse than a guest who
    //     has to check back. Logged so it is at least visible operationally,
    //     and the caller records the failure on the message row so it is
    //     visible in the product too.
    console.error(`[notifications] guest support reply email failed for ${input.guestEmail}: ${result.reason}`);
  }
  return result;
}
