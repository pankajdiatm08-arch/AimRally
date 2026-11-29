import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { assessmentSignalSchema } from "@/lib/api/validation";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * Record an integrity signal (120): the tab was hidden, fullscreen was left,
 * a paste was blocked.
 *
 * ⚠️  ADVISORY EVIDENCE FOR A HUMAN, NEVER A VERDICT. Every one of these is
 *     client-reported and trivially spoofable — a browser cannot close another
 *     app, cannot stop a second device, cannot stop a phone camera. Nothing
 *     here touches a score, and the creator's report labels it as such.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["learner"]);
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);

  const { id } = await context.params;
  const parsed = assessmentSignalSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  try {
    await store().assessments.recordSignal(id, parsed.data.kind);
    return ok({ recorded: true });
  } catch (error) {
    return failFromError(error);
  }
}
