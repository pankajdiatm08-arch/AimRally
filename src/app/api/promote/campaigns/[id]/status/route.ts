/**
 * 228 — record where a pool was shared: requested / joined / posted /
 * declined, or `discovered` when a place is opened.
 *
 * Idempotent in Postgres: one row per pool and place, each status keeping
 * the moment it was first reached. A person who is not this pool's
 * organiser is refused there with 403, whatever this route believes.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { campaignIdSchema, setStatusSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);
  const parsed = setStatusSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const progress = await store().promote.setStatus(campaignId.data, parsed.data.channelRef, parsed.data.status);
    return ok({ progress });
  } catch (error) {
    return promoteFail(error, {
      FORBIDDEN: "Only this pool's organiser can record where it was shared.",
      NOT_FOUND: "That place is no longer listed. Reload the page to see the current list.",
    });
  }
}
