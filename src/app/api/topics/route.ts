import { freeTextQuery } from "@/lib/api/freeText";
import { consume } from "@/lib/api/rateLimit";
import { consumeBoth } from "@/lib/api/sharedRateLimit";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { setTopicsSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { notifyTopicFollowersOfFirstSession } from "@/lib/topics/service";

export const dynamic = "force-dynamic";

/**
 * Topic typeahead, and whatever the caller already has selected.
 *
 * Public: topics are a shared vocabulary, and the picker has to work
 * before somebody commits to anything. What is NOT public is a learner's
 * selected topics — those come back only for the signed-in caller, and
 * RLS enforces it independently.
 *
 * `?q=` searches; an empty query returns the popular ones so the box is
 * never blank.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  // A NUL byte here reaches `search_topics` and `similar_topics` as a bind
  // parameter, which Postgres refuses outright. See `freeTextQuery`.
  const q = freeTextQuery(url.searchParams.get("q"));
  const sessionId = url.searchParams.get("sessionId");

  const data = store();
  const identity = await getIdentity();

  const suggestions = q.trim() ? await data.topics.search(q) : await data.topics.popular();

  // I2: near-duplicates, for the "did you mean…" prompt at creation.
  // `search_topics` above matches the WHOLE typed phrase as a substring —
  // "pointers in c" never matches "c-pointers". `similar_topics` does cheap
  // per-word overlap instead, which is the one that catches that case. Only
  // worth asking once there is enough text to mean something.
  const similar = q.trim().length >= 2 ? await data.community.similarTopics(q) : [];

  return ok({
    suggestions,
    similar,
    // Only ever the caller's own. A learner's topics are private.
    mine: identity
      ? {
          mentor: await data.topics.mineAsMentor(identity.userId),
          learner: await data.topics.mineAsLearner(identity.userId),
        }
      : null,
    session: sessionId ? await data.topics.forSession(sessionId) : null,
  });
}

/**
 * Replace the caller's topics, or a session's.
 *
 * Replace-in-full rather than add-one: the UI is a chip list, and "what
 * it looks like now" is the only state the user has in mind. Anything
 * that is not already a topic gets created — that is the entire point.
 */
export async function PUT(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  // Anyone can create a topic, which is the point — but "anyone" and
  // "unlimited" are different things. Keyed on the user, not the IP:
  // creating topics requires a session anyway, so the stronger subject
  // is free.
  const gate = await consumeBoth("topicWrite", identity.userId, consume);
  if (!gate.allowed) {
    return fail(
      "RATE_LIMITED",
      `Too many topic changes. Try again in ${Math.ceil(gate.retryAfter / 60)} minutes.`,
      429
    );
  }

  const parsed = setTopicsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store();

    // I1: three blocked topics in thirty days puts this person's topic
    // creation behind review (032's topic_creator_state). 032 keeps every
    // topic "usable immediately, reviewed after" — there is no separate
    // pending status to route into — so this changes only what they are
    // TOLD, via `reviewNotice` below, not whether the topic is created.
    const requiresReview = await data.topics.requiresReview(identity.userId);

    const topics = parsed.data.sessionId
      ? await data.topics.setForSession(parsed.data.sessionId, parsed.data.topics)
      : await data.topics.setMine(parsed.data.role ?? "learner", parsed.data.topics);

    // I3: a session just attached to these topics — for whichever of them
    // this is genuinely the first upcoming session, tell whoever is
    // waiting. Caught, not propagated: a notification failure here must
    // not turn into "your topics did not save."
    if (parsed.data.sessionId) {
      try {
        await notifyTopicFollowersOfFirstSession(topics);
      } catch (e) {
        console.error("[topics] follower notification failed", e);
      }
    }

    return ok({
      topics,
      ...(requiresReview && {
        reviewNotice:
          "Recent blocked topics mean an admin looks at anything new you create here before it is fully trusted. Existing topics are unaffected.",
      }),
    });
  } catch (e) {
    return failFromError(e);
  }
}
