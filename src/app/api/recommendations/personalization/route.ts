import { z } from "zod";
import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { PERSONALIZATION_ADMIN_FLAG } from "@/lib/recommendations/gate";

/**
 * 227 — the learner's own switch for personalized ranking. A separate route
 * rather than a widened `/api/recommendations/preferences`, so the existing
 * contract is untouched.
 *
 * Refused while the admin switch is off, in the same shape every gated route
 * uses: with the admin off the feature does not exist, so there is nothing
 * to read and nothing to record. The database refuses the write as well.
 *
 * `null` clears the choice back to "never asked". The product UI only ever
 * sends a boolean; `null` exists so `probe:personalization-gate` can put a
 * borrowed persona back exactly as it found it.
 */
const schema = z.object({ personalized: z.boolean().nullable() }).strict();

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await isEnabled(PERSONALIZATION_ADMIN_FLAG))) return failDisabled();
  try {
    return ok({ personalized: await store().personalization.myChoice(guard.identity.userId) });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await isEnabled(PERSONALIZATION_ADMIN_FLAG))) return failDisabled();
  const parsed = schema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    return ok({ personalized: await store().personalization.setChoice(parsed.data.personalized) });
  } catch (e) {
    return failFromError(e);
  }
}
