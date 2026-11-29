import { NextResponse } from "next/server";
import { handleWebhook } from "@/lib/payments/service";
import { webhookOutcome } from "@/lib/payments/webhookHttp";

export const dynamic = "force-dynamic";

/**
 * Razorpay's webhook — the URL already registered in the Razorpay dashboard.
 *
 * Three things make this safe, and all three matter:
 *
 * 1. THE RAW BODY IS READ AS TEXT, never parsed first. An HMAC is over
 *    exact bytes — re-serialising JSON changes them and every signature
 *    fails, or worse, appears to pass against a re-encoded payload.
 * 2. The signature is verified before anything is recorded. An unverified
 *    webhook moves nothing (rule 7, fail closed).
 * 3. Idempotency is the unique constraint on the aggregator's event id, so
 *    a retry is a no-op rather than a second charge.
 *
 * ⚠️  285: PINNED TO RAZORPAY, not to whichever provider is active. After an
 *     admin switches new checkouts to another provider, Razorpay still sends
 *     captures and refund results for the orders IT holds, and they must
 *     still be accepted here. In dry run this is the mock aggregator, as it
 *     always was. Other providers have their own path:
 *     `/api/payments/webhook/<provider>`.
 *
 * Answer codes are `webhookOutcome`'s, shared with every provider's route.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const signature =
    req.headers.get("x-razorpay-signature") ?? req.headers.get("x-webhook-signature");

  const { status, body } = await webhookOutcome(
    () => handleWebhook(raw, signature, { gateway: "razorpay", headers: req.headers }),
  );
  return NextResponse.json(body, { status });
}
