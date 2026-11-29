/**
 * How many devices are in this class, against how many learners (179).
 *
 * ⚠️  A MEASUREMENT, NOT A GATE. NOTHING HERE BLOCKS ANYBODY.
 *
 *     Sharing a login is permitted deliberately at launch — it is cheap
 *     word-of-mouth, and it cannot inflate attendance or forge a certificate,
 *     because presence is one row per `(class, learner)` crediting only the
 *     gap since the last beat by any device. What it costs is seat economics.
 *
 *     So the useful thing is not enforcement, it is the NUMBER: a class with
 *     eight seats taken and twelve learner devices present has four people
 *     sharing. That figure is what should decide whether
 *     `enableSingleDeviceLiveJoin` is ever switched on, rather than a guess.
 *
 *     Deliberately NOT flag-gated. A guardrail should be switched on from
 *     evidence, and gating the evidence behind the guardrail would mean never
 *     having any. `session_device_summary` restricts this to the class's own
 *     mentor and to analytics/platform staff.
 */
import { fail, failFromError, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  try {
    return ok(await store().liveDelivery.deviceSummary(id));
  } catch (e) {
    return failFromError(e);
  }
}
