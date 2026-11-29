import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { respondCoMentorSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Invitations addressed to the signed-in mentor. Unanswered first. */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    const invites = await store().community.myCoMentorInvites();
    return ok({
      invites,
      pending: invites.filter((i) => i.acceptedAt == null && i.declinedAt == null).length,
    });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Accept or decline.
 *
 * ⚠️  ONLY THE INVITED MENTOR CAN ANSWER — the session id comes from the
 *     body but the person comes from the session cookie, so a lead cannot
 *     accept on somebody's behalf. `NOT_FOUND` if there is no invitation for
 *     the caller, which is also the answer for somebody else's invitation:
 *     confirming one exists would leak who was asked.
 *
 *     Not flag-gated. `enableCoTeaching` can be switched off while an
 *     invitation is outstanding, and that invitation is still blocking a
 *     payout — so answering it has to stay possible or the flag becomes a
 *     way to freeze somebody's money.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const body = await req.json().catch(() => ({}));
  const sessionId = typeof body?.sessionId === "string" ? body.sessionId : "";
  if (!sessionId) {
    return fail("VALIDATION_FAILED", "Which session?", 422, "sessionId");
  }

  const parsed = respondCoMentorSchema.safeParse(body);
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().community.respondToCoMentorInvite(sessionId, parsed.data.accept);
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
