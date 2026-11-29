import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { resolveDisputeSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { resolveDispute } from "@/lib/disputes/service";

/** The admin queue: every dispute still holding money. Needs `finance`. */
export async function GET() {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  return ok({ disputes: await store().disputes.open() });
}

/**
 * Resolve a dispute, either way.
 *
 * Scoped to `finance` as of migration 023: a dispute resolution decides
 * who keeps money, so it is a financial act wearing a moderation hat.
 *
 * SEPARATION OF DUTIES is enforced by the database, not here. An admin who
 * taught the session, paid for it or sat in it gets SEPARATION_OF_DUTIES
 * (403) from `resolve_dispute` itself — which is the point, because this
 * is exactly the check that gets skipped by whoever is closest to the
 * incident. Holding the finance scope does not exempt anyone from it.
 */
export async function POST(req: Request) {
  const guard = await requireScope("finance");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = resolveDisputeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await resolveDispute(parsed.data));
  } catch (e) {
    return failFromError(e);
  }
}
