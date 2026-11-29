import { ok, fail, failFromError, failValidation,failDisabled } from "@/lib/api/response";
import { followTopicSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * I3 — follow and unfollow a topic.
 *
 * The slug is RESOLVED through any merge chain first, so following a topic
 * that was later merged lands you on the survivor rather than on a dead
 * slug — and you are counted once, not twice.
 *
 * ⚠️  G8: A LABEL WITH NO MATCHING TOPIC CREATES ONE. The zero-result
 *     search state offers "follow the topic" for a term nobody has typed
 *     before — without this, that button only worked for topics that
 *     already existed, which is never the term that just drew a blank.
 *     `ensureTopic` never touches the caller's own topic list, unlike
 *     `set_my_topics` — following a new term must not silently replace
 *     everything else they already follow.
 */
export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  if (!(await isEnabled("enableTopicFollows"))) {
    return failDisabled();
  }

  const parsed = followTopicSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();
    const slug = parsed.data.slug
      ? await data.community.resolveTopic(parsed.data.slug)
      : await data.topics.ensureTopic(parsed.data.label!);
    await data.community.followTopic(slug, identity.userId);
    return ok({ following: true, slug });
  } catch (e) {
    return failFromError(e);
  }
}

/**
 * Unfollow. Works with the flag off — a control that can create a
 * subscription must always be able to end one.
 */
export async function DELETE(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = followTopicSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  // Unfollowing a topic that has to be created first is not a real case —
  // a label with nothing to match means there was never a follow to undo.
  if (!parsed.data.slug) return fail("VALIDATION_FAILED", "slug is required.", 422, "slug");

  try {
    const data = store();
    const slug = await data.community.resolveTopic(parsed.data.slug);
    await data.community.unfollowTopic(slug, identity.userId);
    return ok({ following: false, slug });
  } catch (e) {
    return failFromError(e);
  }
}
