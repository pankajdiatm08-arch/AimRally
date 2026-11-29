import { fail, failDisabled, failFromError, failValidation, ok } from "@/lib/api/response";
import { addPaymentStageSchema, paymentStageRouteSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { PAYMENT_STAGE_AUTHORING_FLAG, addPaymentStage, paymentStageAuthoring } from "@/lib/disputes/service";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  A class's payment stages, as its partner authors them (migration 266).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  NOTHING COULD CREATE A PAYMENT STAGE BEFORE THIS. The only route on
 *     `session_deliverables` marked one delivered; stages came from seed data.
 *
 * Partner-only at the door (`requireRole(["mentor"])`); WHICH partner is the
 * database's call — `payment_stage_actor` refuses anyone but the class's own
 * partner, and finance staff need a reason this route never sends. The flag
 * is checked here AND in the RPC, so a stale client cannot reach a closed
 * door either way (rule 7).
 */
export async function GET(_req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const ids = paymentStageRouteSchema.safeParse({ sessionId: id });
  if (!ids.success) return failValidation(ids.error);

  try {
    const snapshot = await paymentStageAuthoring(ids.data.sessionId);
    if (!snapshot) return failDisabled();
    return ok(snapshot);
  } catch (e) {
    return failFromError(e);
  }
}

/** Add a stage at the end. Body: `{ label, chapterId? }`. */
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const guard = await requireRole(["mentor"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  if (!(await isEnabled(PAYMENT_STAGE_AUTHORING_FLAG))) return failDisabled();

  const ids = paymentStageRouteSchema.safeParse({ sessionId: id });
  if (!ids.success) return failValidation(ids.error);

  const parsed = addPaymentStageSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    const result = await addPaymentStage({
      sessionId: ids.data.sessionId,
      label: parsed.data.label,
      chapterId: parsed.data.chapterId ?? null,
    });
    return ok(result, 201);
  } catch (e) {
    return failFromError(e);
  }
}
