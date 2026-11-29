/**
 * POST /api/calls/sweep — settle abandoned calls and purge leftover
 * signalling (migration 229's `sweep_in_app_calls`).
 *
 * ⚠️  NOT SCHEDULED BY ANYTHING YET, DELIBERATELY. The owner asked that this
 *     feature not touch the existing sweep, so it is a separate entry point
 *     for whoever decides to schedule it. Nothing depends on it running:
 *     every read and write of a call settles that call lazily first. It only
 *     bounds how long a call both people walked away from keeps its signals.
 *
 * Same contract as /api/cron/campaign-sweep: a shared secret that FAILS
 * CLOSED when unset.
 */
import { fail, failFromError, ok } from "@/lib/api/response";
import { sweepCalls } from "@/lib/calls/service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return fail("FORBIDDEN", "CRON_SECRET is not configured.", 403);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return fail("FORBIDDEN", "Invalid cron credentials.", 403);
  }
  try {
    return ok(await sweepCalls());
  } catch (e) {
    return failFromError(e);
  }
}
