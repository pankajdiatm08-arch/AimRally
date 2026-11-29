import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { recordChargebackSchema, resolveRecoverySchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { recordChargeback, resolveRecovery } from "@/lib/payments/chargebacks";

/**
 * The chargeback queue, with the platform's current exposure.
 *
 * Exposure is shown as a number rather than left to be inferred from a
 * list — it is the figure that decides whether this is a nuisance or a
 * problem, and nobody adds up a list.
 */
export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const data = store();
  return ok({
    chargebacks: await data.finance.chargebacks(),
    recoveryCases: await data.finance.recoveryCases(),
    openExposurePaise: await data.finance.openExposurePaise(),
  });
}

/**
 * Record a chargeback by hand.
 *
 * The aggregator's own notification is the normal path; this exists
 * because the first few will arrive by email while the webhook mapping is
 * still being confirmed, and a chargeback that cannot be recorded is a
 * chargeback that gets handled in a spreadsheet.
 *
 * Idempotent on the aggregator's id, so recording the same one twice does
 * not open two recovery cases.
 */
export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = recordChargebackSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await recordChargeback(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}

/** Close a recovery case. Unholds the mentor's payouts if nothing is left. */
export async function PATCH(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = resolveRecoverySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await resolveRecovery(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}
