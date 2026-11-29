import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * A recipient clears their own notification — the act of reading it, per
 * 116. Ownership is enforced twice: RLS on the write itself, and the
 * repository's own `eq("user_id", ...)` filter, so a caller can never
 * touch a row that is not theirs even if one of the two guards were ever
 * removed by mistake.
 *
 * Still DELETE as a verb — from the caller's point of view the notification
 * is gone. Underneath it is a dismissal, because the row doubles as the
 * idempotency claim the sweeps dedupe on (118).
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await params;
  const numericId = Number(id);
  if (!Number.isInteger(numericId)) return fail("VALIDATION_FAILED", "Invalid notification id.", 422);

  try {
    await store().notifications.dismiss(identity.userId, numericId);
    return ok(null);
  } catch (e) {
    return failFromError(e);
  }
}
