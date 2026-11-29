import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { policyOverrideSchema, setScopesSchema } from "@/lib/api/validation";
import { myScopes, requireAdmin, requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * The scope catalogue, and what the caller holds.
 *
 * Readable by any admin — knowing which scopes exist is not itself
 * privileged, and a UI needs it to explain why a control is missing.
 */
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const data = store();
  return ok({
    mine: await myScopes(),
    scopes: [
      { scope: "verification", label: "Verification", description: "Review mentor submissions and profile links. Sees identity documents." },
      { scope: "finance", label: "Finance", description: "Release payouts, issue refunds, resolve disputes and chargebacks, run reconciliation." },
      { scope: "safety", label: "Safety", description: "Resolve safety reports, manage blocks and suspensions." },
      { scope: "platform", label: "Platform", description: "Feature flags, verticals, and granting the admin role itself." },
    ],
    // Present so an admin console can show who holds what.
    admins: guard.identity ? await data.identity.scopesOf(guard.identity.userId) : [],
  });
}

/**
 * Change another admin's scopes. Requires `platform`.
 *
 * The ability to widen someone's reach must itself be scoped, or the whole
 * mechanism is decorative. `CANNOT_SCOPE_SELF` comes from the database:
 * an admin who drops their own `platform` scope cannot grant it back, and
 * if they are the only platform admin the deployment is bricked until
 * someone edits Postgres by hand.
 */
export async function PATCH(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = setScopesSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const scopes = await store().identity.setScopes(
      parsed.data.userId, parsed.data.scopes, parsed.data.reason
    );
    return ok({ userId: parsed.data.userId, scopes });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Restrict a mentor to a subset of refund tiers. Also `platform`.
 *
 * Two real uses: a new mentor capped at Flexible until they have a
 * delivery record, and a mentor with complaints forced to Flexible as a
 * corrective measure. Audited with actor and reason, like a role grant.
 */
export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = policyOverrideSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().refundPolicies.setOverride(
      parsed.data.userId, parsed.data.allowedTiers, parsed.data.reason
    );
    return ok({ userId: parsed.data.userId, allowedTiers: parsed.data.allowedTiers });
  } catch (e) {
    return failFromError(e);
  }
}
