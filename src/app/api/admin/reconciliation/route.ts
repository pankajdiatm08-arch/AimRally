import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { resolveDiscrepancySchema, runReconciliationSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { explain, runReconciliation } from "@/lib/payments/reconciliation";

/**
 * Recent runs and the open discrepancy queue. Needs the `finance` scope.
 *
 * Each discrepancy carries a plain-language headline and the action to
 * take. `unrecorded_refund` tells the person reading it at 9am nothing
 * about what to do next.
 */
export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const data = store();
  const open = await data.finance.openDiscrepancies();

  return ok({
    runs: await data.finance.runs(),
    discrepancies: open.map((d) => ({ ...d, ...explain(d) })),
  });
}

/**
 * Run a day's reconciliation. Needs the `finance` scope.
 *
 * ⚠️  IT CHANGES NO MONEY STATE. It compares, records differences and
 *     escalates anything older than 48 hours. Corrections are the PATCH
 *     below, one at a time, each with a reason.
 */
export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = runReconciliationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    // 285: one provider's orders at a time; omitted is the PAYMENTS_GATEWAY default, as before.
    return ok(await runReconciliation(parsed.data.runDate, parsed.data.gateway));
  } catch (e) {
    return failFromError(e);
  }
}

/** Resolve one discrepancy. Requires a reason, and is audited. */
export async function PATCH(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = resolveDiscrepancySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().finance.resolveDiscrepancy(parsed.data.id, parsed.data.resolution));
  } catch (e) {
    return failFromError(e);
  }
}
