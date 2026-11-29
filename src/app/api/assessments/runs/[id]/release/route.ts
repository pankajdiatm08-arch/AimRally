import { ok, fail, failFromError } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Release marks for a run (122).
 *
 * ⚠️  IRREVERSIBLE, AND THE UI SAYS SO BEFORE THE CLICK. A mark somebody has
 *     already read cannot be recalled, so there is no un-release to offer —
 *     pretending otherwise would be theatre. A second attempt returns
 *     ALREADY_RELEASED rather than silently succeeding.
 *
 * Creator-only, enforced inside the RPC.
 */
export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await context.params;
  try {
    return ok(await store().assessments.releaseResults(id));
  } catch (error) {
    return failFromError(error);
  }
}
