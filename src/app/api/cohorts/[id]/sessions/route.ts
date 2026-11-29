import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { cohortSessionSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Put a session in front of a cohort.
 *
 * ⚠️  ATTACHING CHANGES VISIBILITY ONLY. Every learner still buys their own
 *     seat through the ordinary flow, with their own refund terms frozen
 *     onto their own order. There is no call here that could enrol the
 *     roster, and that absence is the design.
 *
 * ⚠️  THE SESSION'S MENTOR MUST CONSENT — by being the caller, or by being
 *     an active mentor on the roster. Otherwise an institution could attach
 *     somebody else's session and present another mentor's work as its own
 *     programme. Refused across tracks, so a CUET cohort cannot list a BPSC
 *     session.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableCohorts"))) {
    return failDisabled();
  }

  const parsed = cohortSessionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().cohorts.attachSession(id, parsed.data.sessionId);
    return ok({ attached: true }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  // Query parameter, for the same reason as the other DELETEs here: a body
  // on DELETE is legal and widely dropped.
  const sessionId = new URL(req.url).searchParams.get("sessionId") ?? "";
  const parsed = cohortSessionSchema.safeParse({ sessionId });
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().cohorts.detachSession(id, parsed.data.sessionId);
    return ok({ detached: true });
  } catch (e) {
    return failFromError(e);
  }
}
