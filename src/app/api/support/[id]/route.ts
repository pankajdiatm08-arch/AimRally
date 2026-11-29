import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { closeSupportSchema, supportMessageSchema } from "@/lib/api/validation";
import { getIdentity, myScopes } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { deliverGuestSupportReply } from "@/lib/notifications/supportDelivery";

export const dynamic = "force-dynamic";

/**
 * One conversation and its thread.
 *
 * ⚠️  A GUEST CONVERSATION IS NOT READABLE BY ITS AUTHOR HERE, and that is
 *     the safe direction. The only thing identifying them is an email
 *     address they typed, and treating a typed address as proof of identity
 *     would let anybody read anybody's support thread by guessing one.
 *
 *     Guests get their replies by email. A thread view needs an account.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    const data = store();
    const conversation = await data.support.byId(id);

    // 404 rather than 403 — a 403 confirms the conversation exists, which is
    // itself information about somebody else's problem.
    if (!conversation) return fail("NOT_FOUND", "No such conversation.", 404);

    // `platform` only — matches migration 035's RLS and RPCs exactly
    // (`has_scope('platform')`, no `safety` clause). Accepting `safety`
    // here would let that page render as authorized and then find nothing
    // readable, or a reply/close call refused with FORBIDDEN the UI never
    // expected — an external review's finding.
    const scopes = await myScopes();
    const isOwner = conversation.userId === identity.userId;
    if (!isOwner && !scopes.includes("platform")) {
      return fail("NOT_FOUND", "No such conversation.", 404);
    }

    return ok({
      conversation,
      messages: await data.support.messages(id),
      canClose: isOwner || scopes.includes("platform"),
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Reply. The database decides who is allowed and flips the status.
 *
 * ⚠️  A GUEST CANNOT REACH THIS ROUTE AS THEMSELVES — no account, no
 *     identity. So a reply landing on a conversation with no `userId` is
 *     always staff replying to a guest, never the reverse, and email is
 *     genuinely the only channel that reaches them: they cannot open the
 *     thread view above without an account either.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = supportMessageSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    const result = await data.support.reply(id, parsed.data.message);

    const conversation = await data.support.byId(id);
    if (conversation && !conversation.userId && conversation.guestEmail) {
      await deliverGuestSupportReply({
        messageId: result.messageId,
        guestEmail: conversation.guestEmail,
        guestName: conversation.guestName,
        subject: conversation.subject,
        body: parsed.data.message,
      });
    }

    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Close it. A reason is required and kept — "resolved" tells whoever reads
 * this in three months nothing at all.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = closeSupportSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().support.close(id, parsed.data.reason));
  } catch (e) {
    return failFromError(e);
  }
}
