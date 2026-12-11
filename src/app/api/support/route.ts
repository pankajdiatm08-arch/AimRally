import { callerKey, consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { createSupportSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { hasSensitiveSupportData, notifySupportInbox } from "@/lib/support/formSubmit";

export const dynamic = "force-dynamic";

/**
 * The support centre — FAQs, and the caller's own conversations.
 *
 * ⚠️  FAQs ARE PUBLIC AND CONVERSATIONS ARE NOT. Somebody with a billing
 *     problem may not be able to sign in — that is often *why* they are
 *     contacting support — so the self-serve answers must not sit behind a
 *     login. Their conversation list does, because it is theirs.
 */
export async function GET() {
  const data = store();

  if (!(await isEnabled("enableContactSupport"))) {
    // Flag off EXPLAINS rather than 404s: a contact page that vanishes
    // leaves somebody with a problem and no route at all.
    return ok({ enabled: false, faqs: [], conversations: [] });
  }

  const identity = await getIdentity();

  // enableSupportBot gates the FAQ matcher specifically, not the contact
  // centre itself — conversations and the form work either way.
  const faqs = (await isEnabled("enableSupportBot")) ? await data.support.listFaqs() : [];

  return ok({
    enabled: true,
    faqs,
    conversations: identity ? await data.support.forUser(identity.userId) : [],
  });
}

/**
 * Open a conversation.
 *
 * ⚠️  GUESTS MAY WRITE IN, and that is deliberate: the person who cannot
 *     sign in is exactly the person who needs support. The schema enforces
 *     `user_id is not null or guest_email is not null`, so an anonymous
 *     report still has a reply address.
 *
 *     Rate limited by CALLER for that reason — an unauthenticated write
 *     path with no limit is a spam queue somebody has to clear by hand.
 */
export async function POST(req: Request) {
  if (!(await isEnabled("enableContactSupport"))) {
    return failDisabled();
  }

  const identity = await getIdentity();

  const parsed = createSupportSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  // A signed-in caller's identity comes from the session, never the body —
  // otherwise anybody could open a conversation as somebody else.
  if (!identity && !parsed.data.email) {
    return fail(
      "VALIDATION_FAILED",
      "An email address is required so we can reply to you.",
      422,
      "email"
    );
  }

  // ⚠️  VALIDATE FIRST, THEN CONSUME. A rejected request must not cost a
  //     token. With the limiter first, five typos locked somebody out of the
  //     support form for an hour — and the person filling it in is already
  //     stuck, often *because they cannot sign in*. Burning the last-resort
  //     channel on a mistyped email is the worst failure this route has.
  //
  //     Spam protection is not weakened: a spammer sends well-formed bodies,
  //     so they pay a token every time. A rejected parse writes nothing.
  //     Same order as `sendOtp`, which limits inside the service.
  const gate = await consumeBoth("support", identity?.userId ?? callerKey(req), consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many messages. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`,
      429
    );
  }

  try {
    const result = await store().support.create({
      name: identity ? null : parsed.data.name ?? null,
      email: identity ? null : parsed.data.email ?? null,
      category: parsed.data.category,
      subject: parsed.data.subject,
      message: parsed.data.message,
      context: parsed.data.context ?? {},
    });

    // Keep the in-app ticket authoritative, then notify the private support
    // inbox for guests. A notification outage must not discard the ticket.
    if (
      !identity &&
      parsed.data.email &&
      !hasSensitiveSupportData(parsed.data) &&
      (await isEnabled("enableFormSubmitContactFallback"))
    ) {
      void notifySupportInbox({
        name: parsed.data.name,
        email: parsed.data.email,
        category: parsed.data.category,
        subject: parsed.data.subject,
        message: parsed.data.message,
      });
    }
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
