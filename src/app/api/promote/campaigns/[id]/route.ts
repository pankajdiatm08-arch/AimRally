/**
 * 228 — the organiser's Promote board for one pool.
 *
 * Signed out → 401. Flag off → the shared "not available". Anyone who is not
 * this pool's organiser → 403 from Postgres (`promote_board`), which is the
 * authority; this route only refuses early where it can.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { boardQuerySchema, campaignIdSchema } from "@/lib/promote/schemas";
import { promoteFail, promoteGate } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await promoteGate();
  if (!gate.ok) return gate.response;

  const { id } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);
  const query = boardQuerySchema.safeParse({ all: new URL(req.url).searchParams.get("all") ?? undefined });
  if (!query.success) return failValidation(query.error);

  try {
    return ok({ board: await store().promote.board(campaignId.data, query.data.all) });
  } catch (error) {
    return promoteFail(error);
  }
}
