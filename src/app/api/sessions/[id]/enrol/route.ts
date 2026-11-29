import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { enrol } from "@/lib/sessions/service";

/**
 * Take a seat. For a free session the seat is confirmed immediately — no
 * order, no escrow, nothing to pay. For a paid one the seat is `reserved`
 * and that is precisely where a payment step will attach when it exists.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;

  try {
    const session = await enrol(id, identity.userId);
    return ok({
      session,
      seat: session.free ? "confirmed" : "reserved",
      paymentRequired: !session.free,
    }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
