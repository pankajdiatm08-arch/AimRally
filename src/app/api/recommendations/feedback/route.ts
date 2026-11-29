import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireRole } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";

/**
 * Behaviour feedback on a recommendation. 239 adds three optional fields: a
 * dismissal's REASON ("wrong subject", "too expensive", …) and the position
 * and surface the item was shown at. A body without them takes 093's writer,
 * exactly as before; with any of them, 239's writer — same gates (the
 * behaviour flag and the learner's own opt-in), same rate limit.
 */
const schema = z.object({
  kind: z.enum(["session", "campaign", "mentor", "peer", "topic"]),
  entityId: z.string().min(1).max(160),
  action: z.enum(["impression", "open", "save", "dismiss", "join", "complete"]),
  queryFingerprint: z.string().length(64).optional(),
  reason: z.enum(["wrong_subject", "too_expensive", "already_know", "not_now", "wrong_time"]).optional(),
  position: z.number().int().min(1).max(500).optional(),
  surface: z.enum(["for_you", "search", "discover", "home", "digest"]).optional(),
}).refine((v) => v.reason === undefined || v.action === "dismiss", { message: "A reason is only accepted on a dismissal.", path: ["reason"] });

export async function POST(req: Request) {
  const g = await requireRole(["learner"]);
  if (!g.ok) return fail(g.code, g.message, g.status);
  if (!(await isEnabled("enableRecommendationBehaviorSignals"))) return ok({ recorded: false });
  const p = schema.safeParse(await req.json().catch(() => ({})));
  if (!p.success) return failValidation(p.error);
  try {
    const { kind, entityId, action, queryFingerprint, reason, position, surface } = p.data;
    if (reason === undefined && position === undefined && surface === undefined) {
      await store().v13.recordRecommendationFeedback(kind, entityId, action, queryFingerprint);
      return ok({ recorded: true });
    }
    const recorded = await store().recommendations.recordFeedbackDetail({
      kind, entityId, action, reason: reason ?? null, position: position ?? null, surface: surface ?? null, queryFingerprint: queryFingerprint ?? null,
    });
    return ok({ recorded });
  } catch (e) {
    return failFromError(e);
  }
}
