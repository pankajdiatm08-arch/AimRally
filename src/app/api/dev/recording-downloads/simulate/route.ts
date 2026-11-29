import { z } from "zod";
import { fail, failFromError, failValidation, ok } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { MOCK_DB, PGLITE_DB, store } from "@/lib/db";
import { IS_PRODUCTION } from "@/lib/config/env";
import { PAYMENTS_DRY_RUN } from "@/lib/payments";
import { simulateCapturedGatewayOrder } from "@/lib/payments/devSimulation";

export const dynamic = "force-dynamic";

const simulationSchema = z.object({
  recordingId: z.string().uuid(),
  orderId: z.string().uuid(),
  outcome: z.enum(["captured", "failed"]),
});

/**
 * Local-only proof for the separate recording-download ledger. It has the
 * same four locks as the class-payment simulator and invokes the shared,
 * signed webhook path—no browser action can create a download grant.
 */
export async function POST(request: Request) {
  if (IS_PRODUCTION) return fail("NOT_FOUND", "Not found.", 404);
  if (!MOCK_DB && !PGLITE_DB) {
    return fail("FEATURE_DISABLED", "The local payment simulator only runs on a local driver.", 403);
  }
  if (!PAYMENTS_DRY_RUN) {
    return fail("FEATURE_DISABLED", "Payments are not in dry run; use the real gateway.", 403);
  }

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  const parsed = simulationSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    // The RPC identifies only the current buyer's eligible order. It may not
    // read another learner's standalone commerce row, even in the simulator.
    const order = await store().recordingDownloads.beginOrder(parsed.data.recordingId);
    if (order.orderId !== parsed.data.orderId) {
      return fail("FORBIDDEN", "Only the buyer can simulate this checkout.", 403);
    }
    if (parsed.data.outcome === "failed") {
      return ok({ orderId: order.orderId, outcome: "failed", movedMoney: false });
    }
    if (order.status === "captured") {
      return ok({ orderId: order.orderId, outcome: "captured", duplicate: true, movedMoney: false });
    }
    if (order.status !== "created" || !order.gatewayOrderId) {
      return fail("CONFLICT", "This sandbox payment has not been prepared. Try the checkout again.", 409);
    }

    const result = await simulateCapturedGatewayOrder({
      gatewayOrderId: order.gatewayOrderId,
      amountPaise: order.amountPaise,
    });
    return ok({
      orderId: order.orderId,
      outcome: "captured",
      duplicate: result.duplicate,
      movedMoney: result.movedMoney,
    });
  } catch (error) {
    return failFromError(error);
  }
}
