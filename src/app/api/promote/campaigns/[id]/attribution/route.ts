/**
 * 228 — visits and attributed joins per place for one pool, as COUNTS.
 *
 * Read-only: joins are worked out by `promote_campaign_attribution` reading
 * the existing members table against recorded visits. Nothing in the join
 * flow is touched, and no visitor is ever named.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { campaignIdSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);

  try {
    return ok({ attribution: await store().promote.attribution(campaignId.data) });
  } catch (error) {
    return promoteFail(error);
  }
}
