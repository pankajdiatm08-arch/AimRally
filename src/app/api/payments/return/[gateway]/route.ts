import { NextResponse } from "next/server";
import { parseProviderId } from "@/lib/payments/registry";

export const dynamic = "force-dynamic";

/**
 * 285. Where a provider sends the BROWSER back after its hosted page —
 * Cashfree's `return_url`, and the redirect / form-post providers' success
 * and failure URLs (PayU POSTs here; Instamojo and Easebuzz redirect).
 *
 * ⚠️  IT TRUSTS NOTHING IT IS GIVEN AND CHANGES NOTHING. Whatever the query
 *     string or form body claims about the payment, the signed server-to-
 *     server webhook is the only thing that moves an order (rule 7). This
 *     route only sends the payer somewhere true: their payments page, which
 *     reads the order's real state. No order id or provider field is echoed
 *     into the redirect, so it is not an open redirect, and nothing is
 *     logged from the body.
 *
 * 303, so a POST from a provider's form becomes a GET of our page.
 */
function back(req: Request, gateway: string | undefined): Response {
  // Known or not, the answer is the same honest page; an unknown provider is
  // only logged, so a typo in a dashboard URL is findable.
  if (parseProviderId(gateway) === null) console.warn("[payments] return from an unknown provider path");
  return NextResponse.redirect(new URL("/orders", req.url), 303);
}

export async function GET(req: Request, ctx: { params: Promise<{ gateway: string }> }) {
  const { gateway } = await ctx.params;
  return back(req, gateway);
}

export async function POST(req: Request, ctx: { params: Promise<{ gateway: string }> }) {
  const { gateway } = await ctx.params;
  return back(req, gateway);
}
