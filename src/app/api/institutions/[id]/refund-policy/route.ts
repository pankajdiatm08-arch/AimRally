import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { institutionRefundPolicySchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The refund terms a college accepts for classes shown to its students (157).
 *
 * ⚠️  `enableInstitutionRefundRuleSetting` IS ENFORCED HERE AND NOWHERE ELSE
 *     BEFORE NOW. The flag existed in 160 and `verify:flag-truth` reported it
 *     read by nothing, because there was no endpoint to read it in — the
 *     capability it names had no way in at all.
 *
 * ⚠️  IT GATES THE WRITE, NOT THE READ. Switching it off must not blank a
 *     screen showing terms that are still in force; an institution has to be
 *     able to see what its students are being sold under even when it can no
 *     longer change it.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    return ok({ policy: await store().cohorts.refundPolicy(id) });
  } catch (e) {
    return failFromError(e);
  }
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableRefunds"))) {
    return fail("FEATURE_DISABLED", "Refunds cannot be processed here at the moment. Contact support and we will handle it directly.", 403);
  }
  if (!(await isEnabled("enableInstitutionRefundRuleSetting"))) {
    return fail(
      "FEATURE_DISABLED",
      "Refund terms for your students are set centrally at the moment.",
      403
    );
  }

  const parsed = institutionRefundPolicySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().cohorts.setRefundPolicy({ institutionId: id, ...parsed.data });
    return ok({ policy: await store().cohorts.refundPolicy(id) });
  } catch (e) {
    return failFromError(e);
  }
}
