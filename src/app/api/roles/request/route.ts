import { ok, fail, failFromError } from "@/lib/api/response";
import { requestRoleSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * A learner asks to become a mentor. 306: the membership starts PENDING
 * (a reviewer approves) or ACTIVE (instant joining), as the admin's "how
 * new tutors join" setting decides in `request_mentor_role`.
 *
 * The learner's existing role, interests and history are untouched: this
 * is the lifecycle case where someone clears their exam and starts
 * mentoring while still preparing for the next stage themselves.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = requestRoleSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return fail("VALIDATION_FAILED", "Only the mentor role can be requested.", 422, "role");

  try {
    const result = await store().identity.requestMentorRole();
    return ok({ ...result, nextStep: result.status === "active" ? "/mentor" : "/mentor/verify" }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
