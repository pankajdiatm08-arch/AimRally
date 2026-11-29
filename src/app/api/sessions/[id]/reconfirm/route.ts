import { ok, fail, failDisabled, failFromError } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

/**
 * The mentor confirms they are running a class (migration 128 Part B).
 *
 * No body: pressing "yes I am running it" answers every outstanding rung.
 * A stage parameter would let a client confirm T-24h and leave T-2h open,
 * which is a half-confirmed session — a state nobody wants and nobody
 * asked for.
 *
 * Ownership is re-checked inside `confirm_session_delivery`, not just
 * here: only the person who would be ghosting can un-ghost themselves, and
 * that has to hold whatever the caller does.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled("enableMentorReconfirmation"))) return failDisabled();

  const { id } = await params;
  try {
    return ok(await store().scheduling.confirmDelivery(id));
  } catch (e) {
    return failFromError(e);
  }
}
