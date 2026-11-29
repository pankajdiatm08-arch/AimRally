import { ok, fail, failFromError } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { serviceStore } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Orders with no aggregator binding, and signed captures that matched none.
 *
 * ⚠️  THIS IS THE ONE RECONCILIATION THAT ANSWERS "DID 182 LEAVE ANYTHING
 *     BEHIND?"
 *
 *     Before migration 182, `attachGatewayOrder` ran a plain `.update()`
 *     against a table with no UPDATE policy. RLS does not raise for that —
 *     it matches zero rows and returns success — so `gateway_order_id`
 *     stayed NULL on every order the app created, and no webhook could ever
 *     find them. 183 added this view to make the damage countable.
 *
 *     There was a script and no endpoint, which meant the answer required
 *     somebody with a terminal and a service key. An operator asking "is any
 *     money stranded right now?" should not need either.
 *
 * ⚠️  `finance` SCOPE, and `serviceStore()` for the read.
 *
 *     The view is granted to `service_role` only and deliberately so: it
 *     lists orders across every learner, which no user-scoped policy should
 *     ever return. Authority is this guard — the read grants nothing on its
 *     own and must never be reachable without it.
 *
 * ⚠️  READ ONLY. It reports; it changes no money state. Re-binding an order
 *     is `attach_gateway_order`, one at a time, from the checkout path that
 *     owns the gateway call — never a bulk repair from a dashboard.
 */
export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  try {
    const rows = await serviceStore().payments.unboundOrders();

    /*
     * The headline is the number an operator actually needs: not "how many
     * rows" but "is anything stranded". Zero unbound orders AND zero
     * unmatched captures is the only combination that means nothing is.
     */
    const unmatchedCaptures = rows[0]?.unmatchedCaptureEvents ?? 0;
    return ok({
      unboundOrders: rows.length,
      unmatchedCaptureEvents: unmatchedCaptures,
      healthy: rows.length === 0 && unmatchedCaptures === 0,
      orders: rows,
    });
  } catch (e) {
    return failFromError(e);
  }
}
