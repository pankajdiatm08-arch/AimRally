import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * What is currently holding up erasure, in terms a person can read.
 *
 * Read-only and safe to call at any time — the privacy page uses it to
 * warn BEFORE somebody commits, rather than surprising them after.
 */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  return ok(await store().learners.deletionBlockers(identity.userId));
}

/**
 * Request erasure (F47 / G3).
 *
 * ⚠️  THIS ALWAYS ACCEPTS. Money in flight QUEUES the request; it never
 *     refuses it. Returning an error when the truthful answer is "accepted,
 *     and it completes on this date" is both wrong and the version that
 *     ends up in front of a regulator — a data principal's right to erasure
 *     is not conditional on our accounting convenience.
 */
export async function POST() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    return ok(await store().learners.requestDeletion(), 202);
  } catch (e) {
    return failFromError(e);
  }
}
