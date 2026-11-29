import { ok, fail, failFromError } from "@/lib/api/response";
import { requireAuth } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Take your own photograph down.
 *
 * ⚠️  DELIBERATELY NOT GATED ON `enableProfilePhotos`.
 *
 *     Every other media route fails closed when the flag is off. This one
 *     must not: if uploads are switched off while somebody's photograph is
 *     live, a flag check here would leave them unable to remove an image of
 *     their own face. Withdrawing is a person exercising control over their
 *     own likeness, and that cannot depend on an operational toggle.
 *
 *     The asymmetry is the rule, not an exception to it: fail closed on
 *     taking something IN, fail open on letting someone take it BACK.
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireAuth();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await ctx.params;
  /*
   * ⚠️  CHECK THE SHAPE HERE, OR POSTGRES ANSWERS 500.
   *
   *     `withdraw_media_asset(p_asset_id uuid)` casts at the boundary, so a
   *     path segment that is not a UUID raises `22P02` before a line of the
   *     function runs — which `failFromError` maps to INTERNAL_ERROR. A
   *     mistyped URL is a client mistake and must read as one; found by a
   *     probe passing `null` in the path.
   */
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id ?? "")) {
    return fail("VALIDATION_FAILED", "That is not an image reference.", 422, "id");
  }

  try {
    // Ownership is checked inside `withdraw_media_asset`, not here — the
    // route is one caller and the rule belongs where it cannot be bypassed.
    await (await store()).media.withdraw(id);

    /*
     * The object stays in the bucket.
     *
     * A withdrawn row is still the record of something a reviewer approved
     * or was about to, and `media_assets` is the only place that history
     * lives. Deleting the bytes would make a later appeal or a safety
     * investigation impossible to answer. Nothing serves it: every read path
     * filters on `approved`, and the profile reference is cleared in the
     * same statement.
     */
    return ok({ assetId: id, moderationStatus: "withdrawn" });
  } catch (error) {
    return failFromError(error);
  }
}
