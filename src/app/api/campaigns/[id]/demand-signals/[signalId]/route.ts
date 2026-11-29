/**
 * 235 — record what happened with one signal (contacted / joined /
 * dismissed / back to new), or that its original was removed. Audited in
 * Postgres. A signal whose poster asked not to be contacted cannot be marked
 * contacted (409). Staff may only dismiss, with a reason.
 */
import { failValidation, ok } from "@/lib/api/response";
import { store } from "@/lib/db";
import { campaignIdSchema, signalIdSchema, updateSignalSchema } from "@/lib/demandSignals/schemas";
import { demandFail, demandGate } from "@/lib/demandSignals/server";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string; signalId: string }> }) {
  const gate = await demandGate();
  if (!gate.ok) return gate.response;
  const { id, signalId } = await ctx.params;
  const campaignId = campaignIdSchema.safeParse(id);
  if (!campaignId.success) return failValidation(campaignId.error);
  const signal = signalIdSchema.safeParse(signalId);
  if (!signal.success) return failValidation(signal.error);
  const parsed = updateSignalSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const data = store().demandSignals;
    const updated = parsed.data.status
      ? await data.setStatus(signal.data, parsed.data.status, parsed.data.reason ?? null)
      : await data.setSourceStatus(signal.data, parsed.data.sourceStatus!);
    return ok({ signal: updated });
  } catch (error) {
    return demandFail(error);
  }
}
