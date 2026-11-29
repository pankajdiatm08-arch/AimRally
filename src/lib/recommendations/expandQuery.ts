/**
 * ═══════════════════════════════════════════════════════════════════════
 *  expand_query — AI FIRST, THE STAFF LEXICON AS THE FALLBACK (239)
 * ═══════════════════════════════════════════════════════════════════════
 *  A search like "sql case interviews" shares no word with "Product
 *  Analytics Interview Clinic". Two sources can bridge that gap, in order:
 *
 *    1. the free-AI layer (`AiUnderstanding`, src/lib/ai) — related concepts
 *       for THIS query, stored for THIS learner only, for 15 minutes, through
 *       `remember_query_expansion` (239);
 *    2. the staff-curated lexicon (`hyper_lexicon`, concept_link rows) —
 *       used by the ranking SQL whenever (1) stored nothing.
 *
 *  ⚠️  THE AI EXTENDS REACH; IT NEVER DECIDES CORRECTNESS. A suggestion only
 *      ADDS candidates to retrieval; every candidate still passes the same
 *      eligibility, visibility and trust rules, and the reason it carries
 *      ("related to your search: …") names the concept, never the model's
 *      prose. AI text is never rendered as fact.
 *
 *  ⚠️  NULL MEANS "USE THE DETERMINISTIC PATH". `structured()` never throws
 *      and returns null when the layer is off (enableAiUnderstanding →
 *      enableAiSearchUnderstanding, checked inside the layer), unconfigured,
 *      out of quota, refused by the privacy scrub, or unsure. Then nothing is
 *      stored and the ranking is byte-identical to the lexicon-only path.
 */
import type { AiUnderstanding } from "@/lib/ai/contract";
import { AI_TASK_DEFINITIONS } from "@/lib/ai/tasks";

/** The shape the ranking SQL accepts: lower-case phrases, 2–60 characters, at most eight. */
const PHRASE = /^[a-z0-9+#.-]+( [a-z0-9+#.-]+)*$/;

export type QueryExpansion = { related: string[]; provider: string };

export async function aiRelatedConcepts(ai: AiUnderstanding | null, query: string | null): Promise<QueryExpansion | null> {
  const q = query?.trim() ?? "";
  if (!ai || q.length < 2 || q.length > 200) return null;
  const def = AI_TASK_DEFINITIONS.expand_query;
  const answer = await ai.structured("expand_query", { system: def.system, user: q }, def.schema, {
    cacheKey: `expand_query:${q.toLowerCase()}`, maxAgeSeconds: 86_400,
  });
  if (!answer) return null;
  const typed = q.toLowerCase().replace(/\s+/g, " ");
  const related = [...answer.value.concepts, ...answer.value.terms]
    .map((x) => x.toLowerCase().replace(/[^a-z0-9+#.\- ]+/g, " ").replace(/\s+/g, " ").trim())
    .filter((x) => x.length >= 2 && x.length <= 60 && PHRASE.test(x) && x !== typed);
  const unique = [...new Set(related)].slice(0, 8);
  return unique.length > 0 ? { related: unique, provider: `${answer.provider}/${answer.model}` } : null;
}

/**
 * Ask the AI for related concepts and, if it answered, store them for this
 * learner's query so the ranking reads them before the lexicon. Never throws:
 * any failure leaves the lexicon path exactly as it was.
 */
export async function expandQueryForRanking(
  ai: AiUnderstanding | null,
  query: string | null,
  remember: (query: string, related: string[], provider: string) => Promise<unknown>,
): Promise<QueryExpansion | null> {
  try {
    const expansion = await aiRelatedConcepts(ai, query);
    if (!expansion || !query) return null;
    await remember(query, expansion.related, expansion.provider);
    return expansion;
  } catch {
    return null;
  }
}
