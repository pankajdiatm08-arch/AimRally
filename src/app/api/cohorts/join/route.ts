import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

const schema = z.object({
  // Length is checked, content is not: the alphabet lives in the database
  // and a client-side character check would only tell somebody guessing
  // which characters are worth trying.
  code: z.string().trim().min(4).max(32),
});

/**
 * Walk through a door (156).
 *
 * ⚠️  NOT ADMIN-GATED — this is the ONE endpoint here a stranger uses. It
 *     needs a session (you cannot be put on a roster anonymously) and
 *     nothing more; the code is the authorisation, exactly as an invite
 *     token is.
 *
 * ⚠️  ONE REFUSAL FOR EVERY KIND OF BAD CODE. Expired, exhausted, switched
 *     off and never-existed are indistinguishable to the caller, or this
 *     becomes an oracle for guessing another institution's codes. The
 *     administrator sees the real reason in the join log.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return fail("FEATURE_DISABLED", "Cohorts are not available right now.", 409);
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await store().cohorts.redeemJoinCode(parsed.data.code);
    return ok(result);
  } catch (error) {
    return failFromError(error);
  }
}
