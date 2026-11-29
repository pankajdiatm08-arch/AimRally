/**
 * 228 — approve or reject a suggested place. A rejection needs a reason,
 * and both decisions are written to the audit log by Postgres.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { adminReviewSchema, channelIdSchema } from "@/lib/promote/schemas";
import { promoteFail } from "@/lib/promote/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ channelId: string }> }) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { channelId } = await ctx.params;
  const id = channelIdSchema.safeParse(channelId);
  if (!id.success) return failValidation(id.error);
  const parsed = adminReviewSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const channel = await store().promote.adminReview(id.data, parsed.data.decision, parsed.data.reason);
    return ok({ channel });
  } catch (error) {
    return promoteFail(error, {
      CONFLICT: "Another live place already uses this address, so this one cannot be approved as well.",
    });
  }
}
