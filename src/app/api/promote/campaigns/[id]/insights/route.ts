/**
 * 246 — how well each place fits this pool, and what each place delivered.
 *
 * Counts and paise only: no visitor, joiner or payer is ever named. Both
 * flags must be on for the caller, and Postgres checks them again with the
 * organiser rule inside `promote_insights`.
 */
import { failValidation, ok } from "@/lib/api/response";
import { insightsGate, promoteInsightsFor } from "@/lib/promote/insights/server";
import { campaignIdSchema } from "@/lib/promote/schemas";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await insightsGate();
  if (!gate.ok) return gate.response;

  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);

  try {
    return ok({ insights: await promoteInsightsFor(campaignId.data) });
  } catch (error) {
    return promoteFail(error, { FORBIDDEN: "Only this pool's organiser can see how its places are doing." });
  }
}
