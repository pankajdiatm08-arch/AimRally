import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { paymentRequestSchema, seatOrderSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { buySeats, requestPayment } from "@/lib/payments/seats";

/** My open "someone please pay for this" links. */
export async function GET() {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  return ok({ requests: await store().learners.myPaymentRequests(identity.userId) });
}

/**
 * Buy one or more seats. The caller is the payer.
 *
 * A single seat for yourself is the ordinary path and needs no flag.
 * Anything else — seats for other people, or several at once — is behind
 * `enableThirdPartyPayment`.
 *
 * `SEAT_ALREADY_PAID` comes from the database: `payment_orders` has
 * UNIQUE(session_id, learner_id), which never saw the case where a parent
 * buys a seat for a child who already has their own order. That is a
 * double charge, and the trigger on `order_beneficiaries` is what catches
 * it.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = seatOrderSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await buySeats({ ...parsed.data, payerId: identity.userId }));
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Generate a link to send to whoever is paying.
 *
 * Reuses a live link rather than minting a second: a learner pressing the
 * button twice must not end up with two relatives each paying.
 */
export async function PUT(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = paymentRequestSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await requestPayment(parsed.data.sessionId, parsed.data.note));
  } catch (e) {
    return failFromError(e);
  }
}
