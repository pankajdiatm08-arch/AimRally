/**
 * 246 — record what staff checked about one place. Reason required and
 * audited; saving exactly what is already there changes and records nothing.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { placeFactsSchema } from "@/lib/promote/insights/schemas";
import { channelIdSchema } from "@/lib/promote/schemas";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { channelId } = await ctx.params;
  const id = channelIdSchema.safeParse(channelId);
  if (!id.success) return failValidation(id.error);
  const parsed = placeFactsSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const { reason, ...facts } = parsed.data;
  try {
    return ok(await store().promote.adminSavePlaceFacts(id.data, facts, reason));
  } catch (error) {
    return promoteFail(error);
  }
}
