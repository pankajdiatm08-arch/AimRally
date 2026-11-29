/**
 * 228 — switch a place off (or back on). Off means organisers stop seeing
 * it; their past progress against it is kept. Reason required, audited.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { adminActiveSchema, channelIdSchema } from "@/lib/promote/schemas";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { channelId } = await ctx.params;
  const id = channelIdSchema.safeParse(channelId);
  if (!id.success) return failValidation(id.error);
  const parsed = adminActiveSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const channel = await store().promote.adminSetActive(id.data, parsed.data.active, parsed.data.reason);
    return ok({ channel });
  } catch (error) {
    return promoteFail(error);
  }
}
