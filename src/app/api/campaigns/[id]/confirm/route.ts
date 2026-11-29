import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { confirmCampaignSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { confirmCampaign } from "@/lib/sessions/service";

/**
 * Turn an accepted pool into a scheduled session. The step that was missing:
 * campaigns previously ended at `mentor_accepted` with nowhere to go.
 *
 * A FREE pool confirms on headcount alone — no payment order, no escrow,
 * and every member's seat is theirs immediately.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await ctx.params;
  const parsed = confirmCampaignSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;

  try {
    const session = await confirmCampaign({
      campaignId: id,
      scheduledAt: d.scheduledAt,
      durationMinutes: d.durationMinutes,
      timezone: d.timezone,
      mode: d.mode,
    });
    return ok({
      session,
      free: session.free,
      paymentRequired: !session.free,
    }, 201);
  } catch (e) {
    return failFromError(e);
  }
}
