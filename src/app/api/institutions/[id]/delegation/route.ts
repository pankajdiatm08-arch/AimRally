import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requestDelegationSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A college asks for one of ITS OWN teachers to be allowed to set terms (158).
 *
 * ⚠️  ONLY FOR THEIR OWN. An institution has no standing to ask for a
 *     capability on behalf of an independent partner — that partner already
 *     has their own terms and needs nobody's permission. Enforced in the
 *     function; not pre-empted here, because a check in two places is a check
 *     that can disagree with itself.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    return ok({ requests: await store().cohorts.delegationRequests(id) });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableRefunds"))) {
    return fail("FEATURE_DISABLED", "Refunds cannot be processed here at the moment. Contact support and we will handle it directly.", 403);
  }

  const parsed = requestDelegationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    await data.cohorts.requestDelegation({ institutionId: id, ...parsed.data });
    return ok({ requests: await data.cohorts.delegationRequests(id) }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const requestId = new URL(req.url).searchParams.get("requestId");
  if (!requestId) return fail("VALIDATION_FAILED", "Which request?", 422, "requestId");

  try {
    const data = store();
    await data.cohorts.withdrawDelegation(requestId);
    return ok({ requests: await data.cohorts.delegationRequests(id) });
  } catch (e) {
    return failFromError(e);
  }
}
