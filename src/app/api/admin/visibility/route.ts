import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { adminSetVisibilitySchema } from "@/lib/api/validation";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * An admin sets visibility on a class, a series or a pool (148).
 *
 * This is the route a partner or a learner takes when they need something
 * they cannot do themselves:
 *
 *   · narrowing a class that already has paid seats, which
 *     `set_session_visibility` refuses for the partner on purpose
 *   · hiding a pool somebody has complained about — a learner cannot set a
 *     pool's visibility at all, because a pool is discoverable BY DESIGN and
 *     that visibility is what attracts a partner
 *   · a whole series at once, whose occurrences follow the definition
 *
 * ⚠️  DELIBERATELY NOT GATED BY `enableSessionVisibility`. The flag governs
 *     whether partners get the CHOICE. An admin acting on a complaint must
 *     not be blocked because somebody turned the partner-facing control off
 *     — that is precisely when they most need to act.
 *
 * ⚠️  THE REASON IS MANDATORY AND AT LEAST TEN CHARACTERS, checked here and
 *     again in the function. This overrides somebody else's decision about
 *     their own class, and the reason is what they read if they ask why.
 */
export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const parsed = adminSetVisibilitySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().sessions.adminSetVisibility(parsed.data);
    return ok({
      entityType: parsed.data.entityType,
      entityId: parsed.data.entityId,
      visibility: parsed.data.visibility,
      // Said out loud because it is the surprising part: hiding a series
      // hides every sitting of it, which is what somebody asking for "hide
      // my batch" means and is not what "hide this class" means.
      appliedTo: parsed.data.entityType === "series"
        ? "the series and every one of its occurrences"
        : `this ${parsed.data.entityType}`,
    });
  } catch (error) {
    return failFromError(error);
  }
}
