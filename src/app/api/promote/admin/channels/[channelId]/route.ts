/**
 * 228 — edit one place in the catalog. The audit row names every field
 * that changed, with before and after for the ones a reviewer cares about.
 * `platform` scope; not gated on the flag (see the collection route).
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { adminChannelSchema, channelIdSchema } from "@/lib/promote/schemas";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { channelId } = await ctx.params;
  const id = channelIdSchema.safeParse(channelId);
  if (!id.success) return failValidation(id.error);
  const parsed = adminChannelSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const { reason, ...input } = parsed.data;

  try {
    return ok({ channel: await store().promote.adminSave(id.data, input, reason) });
  } catch (error) {
    return promoteFail(error);
  }
}
