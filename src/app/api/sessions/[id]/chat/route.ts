import { consume } from "@/lib/api/rateLimit";
import { ok, fail, failDisabled, failFromError, failValidation } from "@/lib/api/response";
import {
  chatSettingsSchema, hideMessageSchema, postMessageSchema,
} from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The chat, and its three switches.
 *
 * ⚠️  Bodies come from `list_chat`, which replaces a hidden message with a
 *     placeholder unless the reader holds the safety scope. Reading the
 *     table directly would hand back exactly the text that was moderated
 *     away — RLS grants whole rows and cannot mask a column.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableSessionChat"))) {
    return ok({ enabled: false, messages: [], settings: null });
  }

  try {
    const data = store();
    return ok({
      enabled: true,
      settings: await data.liveDelivery.chatSettings(id),
      messages: await data.liveDelivery.chat(id),
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Post.
 *
 * Rate limited per caller on top of the database's slow mode: the cooldown
 * is a mentor's pacing tool, this is abuse protection, and they are not the
 * same thing.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  // ⚠️  NOT `CHAT_DISABLED`. That code means "the MENTOR turned chat off for
  //     this class" (codes.ts:212) and renders as exactly that — so using it
  //     for OUR platform flag told a learner their mentor had made a choice
  //     the mentor never made. `CHAT_DISABLED` stays for the real per-class
  //     setting checked further down.
  if (!(await isEnabled("enableSessionChat"))) return failDisabled();

  // ⚠️  IN-PROCESS ONLY, DELIBERATELY — not upgraded to the shared/Postgres
  //     limiter. 60/min is a script backstop, not fraud prevention (see
  //     LIMITS.chat's own comment: "abuse protection, NOT pacing"), and a
  //     mandatory DB round trip on every live chat message would hurt the
  //     exact real-time feel the feature exists for, for a limit two
  //     instances only ever double rather than remove.
  const gate = consume("chat", identity.userId);
  if (!gate.allowed) {
    return fail("RATE_LIMITED", "Too many messages. Slow down a moment.", 429);
  }

  const parsed = postMessageSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const messageId = await store().liveDelivery.postMessage(
      id, parsed.data.body, parsed.data.replyTo ?? null
    );
    return ok({ messageId }, 201);
  } catch (e) {
    // CHAT_DISABLED / CHAT_READ_ONLY / CHAT_REPLIES_DISABLED / CHAT_COOLDOWN
    // each arrive here as their own code, so the UI can say which it was.
    return failFromError(e);
  }
}

/** Change the switches. Mentor only. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = chatSettingsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    await data.liveDelivery.setChatSettings(id, parsed.data);
    return ok({ settings: await data.liveDelivery.chatSettings(id) });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Hide a message. The session's mentor, or an admin with the safety scope.
 *
 * A soft hide: the row survives so a safety review can read what was
 * actually said, and an audit row records who hid it and why.
 */
export async function DELETE(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = hideMessageSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().liveDelivery.hideMessage(parsed.data.messageId, parsed.data.reason);
    return ok({ hidden: true });
  } catch (e) {
    return failFromError(e);
  }
}
