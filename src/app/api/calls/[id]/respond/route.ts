/**
 * POST /api/calls/:id/respond — the callee accepts or declines (migration 229).
 *
 * Accepting re-checks the whole relationship in Postgres, because a refund,
 * a block or a partner switching calls off can land while it rings.
 * Declining is never gated: saying no must always work.
 *
 * `device` is a per-tab id. Only the tab that answered gets `claimed: true`;
 * any other open tab of the same person is told the call was answered
 * elsewhere, instead of negotiating a second answer that would break the
 * first.
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { readJsonObject } from "@/lib/api/body";
import { getIdentity } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { callFailure } from "@/lib/calls/http";
import { respondToCall } from "@/lib/calls/service";
import { callIdSchema, respondSchema } from "@/lib/calls/validation";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const identity = await getIdentity();
  if (!identity) return fail("UNAUTHENTICATED", "Sign in required.", 401);

  const { id } = await ctx.params;
  const callId = callIdSchema.safeParse(id);
  if (!callId.success) return failValidation(callId.error);
  const parsed = respondSchema.safeParse(await readJsonObject(req));
  if (!parsed.success) return failValidation(parsed.error);
  if (parsed.data.action === "accept" && !(await isEnabled("enableInAppCalls"))) return failDisabled();

  try {
    return ok(await respondToCall(callId.data, parsed.data.action, parsed.data.device ?? null));
  } catch (e) {
    return callFailure(e);
  }
}
