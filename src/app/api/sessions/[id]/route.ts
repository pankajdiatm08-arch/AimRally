import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { editDetailsSchema, editSessionTermsSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * One session. Public, because this is what a learner reads before
 * committing — but the participant LIST is only returned to the mentor,
 * who needs it to mark attendance. Everyone else gets counts.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const data = store();

  const session = await data.sessions.summary(id);
  if (!session) return fail("NOT_FOUND", "No such class.", 404);

  const identity = await getIdentity();
  const isMentor = identity?.userId === session.mentorId;
  const enrolled = identity ? await data.sessions.isParticipant(id, identity.userId) : false;
  const mentor = await data.mentors.publicProfile(session.mentorId);
  const myRating = identity ? await data.sessions.myRating(id, identity.userId) : null;

  let roster: { userId: string; name: string | null; attended: boolean }[] | null = null;
  if (isMentor) {
    const participants = await data.sessions.participants(id);
    roster = await Promise.all(
      participants.map(async (p) => ({
        userId: p.userId,
        name: (await data.sessions.profileOf(p.userId))?.fullName ?? null,
        attended: p.attended,
      }))
    );
  }

  return ok({
    session,
    enrolled,
    isMentor,
    myRating,
    mentor: mentor
      ? {
          userId: mentor.userId,
          fullName: mentor.fullName,
          verifiedTitle: mentor.verifiedTitle,
          profileUrl: `/mentors/${mentor.userId}`,
        }
      : null,
    roster,
  });
}

/**
 * Fix the title or description. Owner or admin; the database decides which,
 * so this route does not duplicate the ownership check and cannot drift from
 * it.
 *
 * ⚠️  PRESENTATION ONLY. The subject and price are terms a learner agreed
 *     to — those go through PUT, which is staff-only. A learner who booked
 *     "BPSC answer writing" for ₹499 must not find it renamed into a
 *     different subject at a different price by the person selling it.
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = editDetailsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().scheduling.updateDetails(
      id, parsed.data.title, parsed.data.description,
    ));
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Change the subject or the price. Staff only, with a written reason, and
 * refused outright once a seat is paid — see migration 144 for why
 * cancel-and-refund is the correct remedy at that point rather than an edit.
 */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await getIdentity())) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = editSessionTermsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    return ok(await store().scheduling.updateTerms({
      sessionId: id,
      vertical: parsed.data.vertical,
      pricePaise: parsed.data.pricePaise,
      reason: parsed.data.reason,
    }));
  } catch (e) {
    return failFromError(e);
  }
}
