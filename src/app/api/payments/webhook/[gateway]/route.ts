import { NextResponse } from "next/server";
import { handleWebhook } from "@/lib/payments/service";
import { parseProviderId, PROVIDERS } from "@/lib/payments/registry";
import { webhookOutcome } from "@/lib/payments/webhookHttp";

export const dynamic = "force-dynamic";

/**
 * 285. One webhook path per provider: `/api/payments/webhook/cashfree`,
 * and `/payu`, `/instamojo`, `/easebuzz` as their adapters land — so every
 * implemented provider's webhooks stay accepted whichever one the admin
 * console has made active (a refund result arrives from the provider that
 * took the money, weeks after a switch).
 *
 * The same guarantees as Razorpay's route, which this shares its answer
 * codes with (`webhookOutcome`):
 *
 *   · the RAW body is read as text and handed over unparsed — a signature
 *     is over exact bytes, JSON or form-encoded alike;
 *   · the route's OWN provider verifies it. Never the mock, never the active
 *     provider: a forged or wrongly-signed delivery is 400 and moves nothing;
 *   · idempotency is the unique event id in Postgres, so a replay records
 *     nothing and moves nothing;
 *   · a provider that is still a placeholder answers 400 to everything.
 *
 * An unknown provider is 404, not 400: there is nothing here to sign for.
 */
export async function POST(req: Request, ctx: { params: Promise<{ gateway: string }> }) {
  const { gateway: raw } = await ctx.params;
  const gateway = parseProviderId(raw);
  if (!gateway) return NextResponse.json({ ok: false, error: "unknown payment provider" }, { status: 404 });

  const body = await req.text();
  const header = PROVIDERS[gateway].webhookSignatureHeader;
  const signature = header ? req.headers.get(header) : null;

  const { status, body: answer } = await webhookOutcome(
    () => handleWebhook(body, signature, { gateway, headers: req.headers }),
    `${gateway} webhook`,
  );
  return NextResponse.json(answer, { status });
}
