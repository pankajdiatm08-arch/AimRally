import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { pulseSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * How the room feels right now — F38's live cousin.
 *
 * ⚠️  THE AGGREGATE ONLY, AND NEVER A NAME. A learner will not admit to
 *     being lost if the person grading them can see who said it, and a
 *     pulse nobody sends is worse than no pulse at all — the mentor reads
 *     silence as comprehension.
 *
 *     `pulse_summary` returns counts. There is no endpoint, anywhere, that
 *     returns who sent what.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableLivePulse"))) {
    return ok({ enabled: false, total: 0, signals: [] });
  }

  try {
    return ok({ enabled: true, ...(await store().liveDelivery.pulse(id)) });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Send a signal. Replaces the caller's previous one.
 *
 * PUT rather than POST because there is one current signal per person, not
 * a log of taps — a counter would let one learner tapping "too fast" ten
 * times outvote nine people who are fine.
 */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableLivePulse"))) {
    return failDisabled();
  }

  const parsed = pulseSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().liveDelivery.sendPulse(id, parsed.data.signal);
    return ok({ sent: true });
  } catch (e) {
    return failFromError(e);
  }
}
