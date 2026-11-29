import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { paymentStageRouteSchema, updatePaymentStageSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import {
  PAYMENT_STAGE_AUTHORING_FLAG,
  linkPaymentStagePart,
  movePaymentStage,
  removePaymentStage,
  renamePaymentStage,
} from "@/lib/disputes/service";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; stageId: string }> };

/**
 * One payment stage (migration 266): rename, move, or say which part it
 * covers — one change per request, so each is audited as exactly what it
 * was. Partner-only at the door; which partner, and whether the class's
 * state still allows it, is the database's call (`payment_stage_locks`).
 */
export async function PATCH(req: Request, { params }: Context) {
  const { id, stageId } = await params;
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled(PAYMENT_STAGE_AUTHORING_FLAG))) return failDisabled();

  const ids = paymentStageRouteSchema.required({ stageId: true }).safeParse({ sessionId: id, stageId });
  if (!ids.success) return failValidation(ids.error);

  const parsed = updatePaymentStageSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const where = { sessionId: ids.data.sessionId, stageId: ids.data.stageId };
  try {
    const body = parsed.data;
    const result =
      body.action === "rename" ? await renamePaymentStage({ ...where, label: body.label })
      : body.action === "move" ? await movePaymentStage({ ...where, position: body.position })
      : await linkPaymentStagePart({ ...where, chapterId: body.chapterId });
    return ok(result);
  } catch (e) {
    return failFromError(e);
  }
}

/** Remove a stage; the rest close up so tranches stay 1..n. No body. */
export async function DELETE(_req: Request, { params }: Context) {
  const { id, stageId } = await params;
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled(PAYMENT_STAGE_AUTHORING_FLAG))) return failDisabled();

  const ids = paymentStageRouteSchema.required({ stageId: true }).safeParse({ sessionId: id, stageId });
  if (!ids.success) return failValidation(ids.error);

  try {
    return ok(await removePaymentStage({ sessionId: ids.data.sessionId, stageId: ids.data.stageId }));
  } catch (e) {
    return failFromError(e);
  }
}
