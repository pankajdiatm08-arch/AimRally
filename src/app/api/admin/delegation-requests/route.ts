import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { decideDelegationSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Staff decide whether a college may set terms for its own teacher (158).
 *
 * ⚠️  `finance` OR `platform`, matching the function. Not `verification`:
 *     this is a money capability and the scope split exists so that the
 *     people who approve credentials are not automatically the people who
 *     approve who can keep a learner's money.
 *
 * ⚠️  APPROVAL WRITES THE GRANT INSIDE THE SAME FUNCTION. A decision recorded
 *     without the capability it authorises is the exact shape of bug the
 *     reachability audit keeps finding — a screen saying "approved" over
 *     something nobody can do.
 */
export async function GET(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const status = new URL(req.url).searchParams.get("status");
  try {
    return ok({ requests: await store().cohorts.adminDelegationRequests(status ?? "pending") });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = decideDelegationSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    await data.cohorts.decideDelegation(parsed.data.requestId, parsed.data.approve, parsed.data.reason);
    return ok({ requests: await data.cohorts.adminDelegationRequests("pending") });
  } catch (e) {
    return failFromError(e);
  }
}
