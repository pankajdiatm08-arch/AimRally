/**
 * 235 — the vocabulary, loaded from Postgres and kept for 60 seconds.
 *
 * Server-only. The tables are the source of truth; this is a cache in front
 * of them so a burst of posts does not read four hundred rows each. A staff
 * edit made through the vocabulary routes calls `invalidateDemandVocabulary`
 * in the process that served it; other instances pick it up within the TTL.
 *
 * FAILS SAFE, NOT OPEN. If the tables cannot be read and nothing was loaded
 * before, the result is the EMPTY vocabulary marked `degraded`: language
 * detection still names every script, and nothing is matched — so nothing
 * is stored on a guess. If something was loaded before, the last good copy
 * is kept.
 *
 * `search_synonyms` (111) is read the same way and applied to every post
 * before the vocabulary is consulted.
 */
import { store } from "@/lib/db";
import type { Synonym } from "./understand";
import { compileVocabulary, EMPTY_RAW_VOCABULARY, type Vocabulary } from "./vocabularyModel";

const TTL_MS = 60_000;

type Cached = { at: number; vocabulary: Vocabulary; synonyms: Synonym[] };
let cached: Cached | null = null;
let inflight: Promise<Cached> | null = null;

async function load(): Promise<Cached> {
  const data = store();
  const [raw, synonyms] = await Promise.all([
    data.demandSignals.vocabulary(),
    data.recommendations.searchSynonyms().catch(() => []),
  ]);
  return {
    at: Date.now(),
    vocabulary: compileVocabulary(raw),
    synonyms: synonyms.map((s) => ({ term: s.term, canonical: s.canonical })),
  };
}

export async function demandVocabulary(): Promise<{ vocabulary: Vocabulary; synonyms: Synonym[] }> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached;
  inflight ??= load()
    .then((next) => {
      cached = next;
      return next;
    })
    .catch(() => {
      if (cached) return cached;
      return { at: 0, vocabulary: compileVocabulary(EMPTY_RAW_VOCABULARY, { degraded: true }), synonyms: [] };
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** After a staff edit: the next read loads the tables again. */
export function invalidateDemandVocabulary(): void {
  cached = null;
}
