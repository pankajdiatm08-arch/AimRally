import { z } from "zod";
import { ok, fail, failFromError, failValidation } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";

/**
 * The hyper ranking's vocabulary (239, `hyper_lexicon`): concept links,
 * typed-constraint cues, exam stages, generic topics, noise words. Data, not
 * code — staff add, disable or remove a row here and the next search uses it.
 * Every write goes through an audited RPC (an `audit_log` row per change).
 */
const KINDS = [
  "concept_link", "budget_cue", "budget_cue_after", "currency", "day", "daypart", "horizon_cue",
  "horizon_unit", "urgency", "level", "language", "intent_noise", "exam_stage", "generic_topic", "goal_noise",
] as const;
const phrase = z.string().trim().toLowerCase().min(1).max(60).regex(/^[a-z0-9₹.+#-]+( [a-z0-9₹.+#-]+)*$/, "lower-case words, digits and ₹ . + # - only, single spaces");

const upsertSchema = z.object({
  kind: z.enum(KINDS),
  term: phrase,
  value: phrase.nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
  active: z.boolean().default(true),
  reason: z.string().trim().min(3).max(300),
});
const deleteSchema = z.object({ id: z.string().uuid(), reason: z.string().trim().min(3).max(300) });

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().recommendations.rankingVocabulary());
  } catch (error) {
    return failFromError(error);
  }
}

export async function POST(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = upsertSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    const id = await store().recommendations.adminUpsertRankingVocabulary({
      kind: parsed.data.kind, term: parsed.data.term, value: parsed.data.value ?? null,
      note: parsed.data.note ?? null, active: parsed.data.active, reason: parsed.data.reason,
    });
    return ok({ id });
  } catch (error) {
    return failFromError(error);
  }
}

export async function DELETE(request: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = deleteSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  try {
    await store().recommendations.adminDeleteRankingVocabulary(parsed.data.id, parsed.data.reason);
    return ok(null);
  } catch (error) {
    return failFromError(error);
  }
}
