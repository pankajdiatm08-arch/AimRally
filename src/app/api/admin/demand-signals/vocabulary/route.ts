/**
 * 235 — staff curate the matcher's vocabulary at runtime: list every row,
 * add a term or a word, switch one off. Every change is audited in Postgres
 * with the reason. `platform` scope. NOT gated on the flag: the vocabulary is
 * configuration, like search synonyms, and is built before organisers are
 * switched on.
 *
 * The change reaches matching in this process at once (the cache is cleared)
 * and in every other process within the 60-second cache.
 */
import { fail, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { store } from "@/lib/db";
import { vocabularyChangeSchema } from "@/lib/demandSignals/schemas";
import { demandFail } from "@/lib/demandSignals/server";
import { invalidateDemandVocabulary } from "@/lib/demandSignals/vocabularyStore";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  try {
    return ok(await store().demandSignals.vocabularyAdminList());
  } catch (error) {
    return demandFail(error);
  }
}

export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  const parsed = vocabularyChangeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);
  const d = parsed.data;
  try {
    const data = store().demandSignals;
    const saved =
      d.type === "term"
        ? await data.saveTerm({ id: d.id, conceptKey: d.conceptKey, term: d.term, languageCode: d.languageCode, active: d.active, reason: d.reason })
        : d.type === "lexicon"
          ? await data.saveLexicon({
              id: d.id, kind: d.kind, term: d.term, value: d.value, weight: d.weight, languageCode: d.languageCode, active: d.active, reason: d.reason,
            })
          : await data.saveConcept({
              key: d.key, label: d.label, kind: d.kind, families: d.families, implies: d.implies, verticals: d.verticals, active: d.active, reason: d.reason,
            });
    invalidateDemandVocabulary();
    return ok({ saved });
  } catch (error) {
    return demandFail(error, { CONFLICT: "That is already in the vocabulary." });
  }
}
