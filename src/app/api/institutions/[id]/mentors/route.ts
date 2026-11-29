import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { institutionMentorSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * A college's own teachers (158).
 *
 * ⚠️  AN INVITATION, NOT A CLAIM. Affiliation moves who sets the refund terms
 *     on that person's classes, so a one-sided declaration would be a way to
 *     seize an independent partner's terms. The invite creates an `invited`
 *     row and the teacher answers it from their own screen.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  try {
    return ok({ mentors: await store().cohorts.mentors(id) });
  } catch (e) {
    return failFromError(e);
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
  if (!(await isEnabled("enableCohorts"))) {
    return fail("FEATURE_DISABLED", "Institutions are not available right now.", 403);
  }

  const parsed = institutionMentorSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    // By username, like every other person-picker: an id in a request body is
    // something only a developer has, and it leaks who exists.
    const found = await data.cohorts.findByUsername(parsed.data.username);
    if (!found) return fail("NOT_FOUND", "No account with that username.", 404, "username");

    await data.cohorts.inviteMentor(id, found.userId);
    return ok({ mentors: await data.cohorts.mentors(id) }, 201);
  } catch (e) {
    return failFromError(e);
  }
}

/** Either side ends it. `removed`, never deleted — see the function. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return fail("VALIDATION_FAILED", "Which teacher?", 422, "userId");

  try {
    await store().cohorts.removeMentor(id, userId);
    return ok({ removed: true });
  } catch (e) {
    return failFromError(e);
  }
}
