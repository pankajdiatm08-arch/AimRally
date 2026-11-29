import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { mentorAcceptCampaignSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { takePool } from "@/lib/campaigns/service";

/**
 * A verified mentor claims the pot. Fires `mentor_accepted_campaign` to
 * every committed learner — the moment the price locks, so it is the single
 * most consequential notification in the whole mechanic.
 *
 * The mentor role is checked here for a clean 403; the DATABASE separately
 * refuses anyone whose verified_title is still null, anyone in the pool
 * themselves, and a pool past its deadline (265).
 *
 * ⚠️  265: WHILE THE POOL'S CREATOR CHOOSES (`enablePoolPartnerChoice`),
 *     "ACCEPT" BECOMES "OFFER". The response says which happened, so an old
 *     client posting here makes an offer rather than being refused.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await ctx.params;
  const parsed = mentorAcceptCampaignSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await takePool({
      campaignId: id, outline: parsed.data.outline, partnerId: guard.identity.userId,
    });
    return result.kind === "accepted"
      ? ok({ campaign: result.campaign, offered: false })
      : ok({ offerId: result.offerId, offered: true }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
