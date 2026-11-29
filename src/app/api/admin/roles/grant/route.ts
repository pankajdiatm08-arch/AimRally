import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { grantRoleSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Grant a role to another user. Granting ADDS a membership; it never
 * replaces one, so a learner promoted to mentor stays a learner.
 *
 * For role = 'admin' the database additionally enforces that the target
 * is internal staff (profiles.is_internal) with a company email on the
 * allowlist. There is deliberately no way to bypass that from here.
 */
export async function POST(req: Request) {
  const guard = await requireScope("platform"); // 276: the scope the database now requires too
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = grantRoleSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { userId, role, reason } = parsed.data;

  try {
    const result = await store().identity.grantRole(userId, role, reason);
    return ok({ ...result, status: "active" });
  } catch (e) {
    return failFromError(e);
  }
}
