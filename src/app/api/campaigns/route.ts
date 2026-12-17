import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { createCampaignSchema } from "@/lib/api/validation";
import { getIdentity } from "@/lib/auth/guards";
import { createCampaign } from "@/lib/campaigns/service";
import { store } from "@/lib/db";

/**
 * Discovery feed of learner-originated demand. Public: this is half of the
 * unified search in Feature 17, shown next to mentor-created sessions.
 *
 * Only aggregates are returned — count and pooled value, never the member
 * list. Who else is in a pool is nobody's business until they join.
 *
 * 265: a pool past its deadline is not listed, whether or not the sweep has
 * expired it yet (`listByStatus`).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const scope = url.searchParams.get("scope");

  const data = store();

  if (scope === "mine") {
    const identity = await getIdentity();
    if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);
    return ok({ campaigns: await data.campaigns.listForMember(identity.userId) });
  }

  const [gathering, open] = await Promise.all([
    data.campaigns.listByStatus("gathering_learners"),
    data.campaigns.listByStatus("open_to_mentors"),
  ]);

  // Actionable first (Feature 17): a pool a mentor can claim today ranks
  // above one still gathering.
  return ok({ campaigns: [...open, ...gathering] });
}

export async function POST(req: Request) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const parsed = createCampaignSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const campaign = await createCampaign({
      originatorId: identity.userId,
      title: d.title,
      verticalKey: d.verticalKey,
      description: d.description ?? null,
      perLearnerPaise: d.perLearnerPaise,
      viabilityPaise: d.viabilityPaise,
      floorLearners: d.floorLearners,
      expiresInDays: d.expiresInDays,
      mentorSlots: d.mentorSlots,
      // 265. Who started it, from the role they are acting in. The database
      // refuses `mentor` from anybody without an active partner role.
      origin: identity.activeRole === "mentor" ? "mentor" : "learner",
    });
    return ok({ campaign }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
