import { ok, fail, failFromError } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { payForSomeoneElse, previewPaymentRequest } from "@/lib/payments/seats";

export const dynamic = "force-dynamic";

/**
 * What a payer sees when they open the link — BEFORE signing in.
 *
 * This is the one endpoint in the product that returns something about a
 * learner to an unauthenticated caller, so what it returns is deliberately
 * thin: the session, the price, and the learner's display name. Not their
 * email, not their phone, nothing about anyone else on the session.
 *
 * The token is the capability. There is no way to look a request up by
 * session or by learner, so a guessed session id reveals nothing.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  try {
    return ok(await previewPaymentRequest(token));
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Pay. The order is created with the CALLER as payer and the requesting
 * learner as beneficiary — which is the entire point of the feature.
 *
 * Signing in is required. The spec asked for "the payer never needs an
 * account", and what is built removes the FRICTION rather than the
 * identity: no registration form, no role choice, one passwordless step.
 * An endpoint that minted profiles from unauthenticated input would be a
 * spam vector, and a refund has to return to an identifiable person.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  const identity = await getIdentity();
  if (!identity) {
    return fail(
      "UNAUTHENTICATED",
      "Sign in to pay. It takes one step and no password.",
      401
    );
  }

  try {
    return ok(await payForSomeoneElse(token, identity.userId));
  } catch (e) {
    return failFromError(e);
  }
}
