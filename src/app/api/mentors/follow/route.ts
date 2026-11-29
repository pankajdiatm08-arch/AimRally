import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { followSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { followMentor, followState, unfollowMentor } from "@/lib/mentors/follows";

/**
 * Who I follow, or my state for one mentor via `?mentorId=`.
 *
 * The follower COUNT is returned to the mentor themselves and to admins.
 * It is never rendered on a public profile: a low count reads as a verdict
 * on somebody who has simply just joined.
 */
export async function GET(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const mentorId = new URL(req.url).searchParams.get("mentorId");
  if (mentorId) return ok(await followState(identity.userId, mentorId));

  return ok({ following: await store().learners.following(identity.userId) });
}

/**
 * Follow a mentor.
 *
 * An unverified mentor returns NOT_FOUND rather than succeeding: following
 * a pending applicant would promise notifications that cannot arrive. A
 * block in either direction returns BLOCKED.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = followSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await followMentor(parsed.data.mentorId);
    return ok(await followState(identity.userId, parsed.data.mentorId));
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Unfollow. Works even with the flag off — a control that can create a
 * subscription must always be able to end one.
 */
export async function DELETE(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = followSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await unfollowMentor(parsed.data.mentorId);
    return ok(await followState(identity.userId, parsed.data.mentorId));
  } catch (e) {
    return failFromError(e);
  }
}
