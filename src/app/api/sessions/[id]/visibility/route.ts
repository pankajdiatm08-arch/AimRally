import { ok, fail, failFromError, failValidation, failDisabled } from "@/lib/api/response";
import { setSessionVisibilitySchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * The partner changes who can find their own class (148).
 *
 * ⚠️  THE FLAG GATES SETTING IT, NEVER READING IT. Switching
 *     `enableSessionVisibility` off must not republish batches that are
 *     already private — an operator toggling a flag should never be able to
 *     leak somebody's class. So this route refuses to CHANGE anything while
 *     the flag is down, and the read policies in 148 go on honouring
 *     whatever is stored.
 *
 * ⚠️  WIDENING IS ALWAYS ALLOWED; NARROWING STOPS ONCE A SEAT IS SOLD.
 *     Enforced in `set_session_visibility`, not here — somebody who bought a
 *     seat in a publicly listed class, chosen partly because it was public,
 *     did not agree to be moved into a private roster. Past that point it
 *     takes an admin, who leaves a reason on the record.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableSessionVisibility"))) return failDisabled();

  const { id } = await ctx.params;
  const parsed = setSessionVisibilitySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().sessions.setVisibility(id, parsed.data.visibility);
    return ok({ sessionId: id, visibility: parsed.data.visibility });
  } catch (error) {
    return failFromError(error);
  }
}
