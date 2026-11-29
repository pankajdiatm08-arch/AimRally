import { ok, fail, failFromError,failDisabled } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { startSeriesCheckout } from "@/lib/payments/service";

/**
 * Buy every remaining class in a series with one action.
 *
 * Reuses `create_payment_order` once per remaining occurrence rather than a
 * single combined order — see the header of `startSeriesCheckout` for why:
 * no RPC exists to write the single `series_enrolments` row the schema was
 * shaped around, and adding one is a new migration, out of bounds here.
 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableSeries"))) {
    return failDisabled();
  }

  const { id } = await ctx.params;

  try {
    const result = await startSeriesCheckout({ seriesId: id, learnerId: identity.userId });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
