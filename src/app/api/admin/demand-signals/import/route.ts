/**
 * 235 — staff import of a CSV or JSON export a platform gave us.
 *
 * Only the url / platform / text / posted_at columns are read — an author or
 * contact column in the file is ignored, never stored. Every row goes through
 * the same pipeline as a pasted post; the run reports how many were added,
 * duplicates, not relevant and refused. Imported signals are labelled
 * "Imported" wherever they are shown (S10 P9).
 */
import { fail, failDisabled, failValidation, ok } from "@/lib/api/response";
import { requireScope } from "@/lib/auth/guards";
import { isEnabled } from "@/lib/config/flags";
import { store } from "@/lib/db";
import { parseImport } from "@/lib/demandSignals/importFile";
import { prepareSignalWithAi, type SignalRow } from "@/lib/demandSignals/pipeline";
import { importSchema } from "@/lib/demandSignals/schemas";
import { demandAi, demandFail, poolContext } from "@/lib/demandSignals/server";
import { DEMAND_SIGNALS_FLAG } from "@/lib/demandSignals/vocabulary";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const guard = await requireScope("platform");
  if (!guard.ok) return fail(guard.code, guard.message, guard.status);
  if (!(await isEnabled(DEMAND_SIGNALS_FLAG))) return failDisabled();
  const parsed = importSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return failValidation(parsed.error);

  const file = parseImport(parsed.data.format, parsed.data.content);
  if (file.rows.length === 0) {
    return fail("VALIDATION_FAILED", file.problems[0] ?? "There are no posts in that file.", 422);
  }

  try {
    const pool = await poolContext(parsed.data.campaignId);
    if (!pool) return fail("NOT_FOUND", "That pool does not exist.", 404);
    if (pool.vocabulary.degraded) {
      return fail("VOCABULARY_UNAVAILABLE", "Matching is unavailable for a moment. Nothing was imported — try again shortly.", 503);
    }
    const rows: SignalRow[] = [];
    const reasons: Record<string, number> = {};
    let notRelevant = 0;
    let refused = 0;
    const ai = demandAi();
    for (const row of file.rows) {
      const outcome = await prepareSignalWithAi(row, pool.understanding, pool.title, pool.vocabulary, { ai, synonyms: pool.synonyms });
      if (outcome.ok) rows.push(outcome.signal.row);
      else if (outcome.code === "NOT_RELEVANT") notRelevant += 1;
      else {
        refused += 1;
        reasons[outcome.code] = (reasons[outcome.code] ?? 0) + 1;
      }
    }
    const result = await store().demandSignals.importBatch(parsed.data.campaignId, "import", null, rows, {
      received: file.rows.length,
      notRelevant,
      refused,
      sourceResults: [],
    });
    return ok({ run: result, refusedBy: reasons, problems: file.problems });
  } catch (error) {
    return demandFail(error);
  }
}
