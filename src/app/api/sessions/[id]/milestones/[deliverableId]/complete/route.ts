import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { markMilestoneComplete } from "@/lib/disputes/service";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; deliverableId: string }> };

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  A partner marks one milestone delivered. This starts the dispute clock.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THIS ROUTE DID NOT EXIST, AND THE WHOLE CHAIN BELOW IT DID.
 *
 *     `mark_milestone_complete` has been in migration 020 since the start,
 *     with an audit row, an ownership check and idempotency. The mock RPC
 *     implements it. `disputes.markComplete` wraps it.
 *     `markMilestoneComplete` in `lib/disputes/service.ts` wraps that.
 *
 *     And nothing called any of it. There was no API route and no UI control,
 *     so **no milestone could ever be marked delivered** — while
 *     `manage/page.tsx` cheerfully rendered a "delivered" count derived from
 *     `completedAt`, a number that could only ever be whatever the seed data
 *     said. `/admin/payouts` is real, reachable and correctly scoped, and had
 *     no organic way to receive anything to release: milestone payouts were a
 *     complete dead end, not a partial one.
 *
 *     Fifth instance today of "the plumbing exists, nothing calls it" —
 *     after `fullName`, `username`, `signUpWithPassword` and the storage
 *     seam. It is the dominant defect class in this codebase and it is
 *     invisible to a green test suite, because there is nothing to fail.
 *
 * ⚠️  NO AUTHORISATION LOGIC HERE, DELIBERATELY.
 *
 *     Migration 020 already refuses anyone who is not the session's own
 *     partner (`FORBIDDEN: only the mentor marks their own milestones`),
 *     refuses an unknown deliverable, and is idempotent on a milestone
 *     already delivered. Re-implementing those checks in the route would
 *     create a second opinion about who may release money — and the two
 *     would drift. The database is the authority; this is a door.
 *
 *     `id` is accepted so the URL reads correctly and stays consistent with
 *     the sibling routes, but the deliverable's own session is what the SQL
 *     checks against — a mismatched pair cannot grant anything.
 */
export async function POST(_req: Request, { params }: Context) {
  const { deliverableId } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    const result = await markMilestoneComplete(deliverableId);
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}
