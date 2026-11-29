import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminSetSessionTimeoutSchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { idleEnforceable } from "@/lib/auth/idle";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The idle-timeout durations, and whether the control can actually be
 * enforced on this deployment.
 *
 * `enforceable` is reported rather than assumed. The deadline is carried in
 * an HMAC-signed cookie, so without `SESSION_ACTIVITY_SECRET` there is
 * nothing to sign with and the timeout cannot be applied. An admin console
 * that showed two happy number fields while the feature did nothing would be
 * the worst possible reading of this screen.
 */
export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    const settings = await store().config.sessionTimeout();
    return ok({ ...settings, enforceable: idleEnforceable() });
  } catch (error) { return failFromError(error); }
}

export async function PATCH(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminSetSessionTimeoutSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().config.adminSetSessionTimeout(parsed.data);
    // Existing sessions keep the deadline they were issued until their next
    // keep-alive, which is at most one idle window away. Said here because
    // "why is it still logging me out at twenty minutes" is otherwise a
    // reasonable thing for an operator to conclude is a bug.
    return ok({ ...parsed.data, enforceable: idleEnforceable(), appliesFrom: "each session's next keep-alive" });
  } catch (error) { return failFromError(error); }
}
