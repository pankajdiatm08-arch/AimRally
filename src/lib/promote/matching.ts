/**
 * ═══════════════════════════════════════════════════════════════════════
 *  228 — WHICH PUBLIC PLACES A POOL IS SHOWN
 * ═══════════════════════════════════════════════════════════════════════
 *  The rule, stated once:
 *
 *    LISTED     active, approved by a person, and not rejected
 *    TRACK      the place is tagged with the pool's track (vertical)
 *    LANGUAGE   the place takes any language (empty list), or the pool's
 *               language is one of its languages — unless "All languages"
 *               is on, which drops this condition and nothing else
 *
 *  A place that fails a condition is still shown when this pool already has
 *  progress recorded against it, so "Already posted" never loses a row
 *  because somebody changed the pool's language or an admin retired the
 *  place afterwards. That exception lives in the caller (the board), not in
 *  `matchesPool`, which answers the pure question.
 *
 *  Migration 228's `promote_board` applies the identical predicate in SQL,
 *  and the mock driver calls these functions directly; the pglite test runs
 *  one fixture through both.
 */
import type { LanguageMatch } from "./vocabulary";

export type MatchableChannel = {
  verticalTags: readonly string[];
  languages: readonly string[];
  isActive: boolean;
  approvedAt: string | null;
  rejectedAt: string | null;
};

export type PoolForMatching = { verticalKey: string; language: string };

/** Visible to organisers at all: active, approved, not rejected. */
export function isListed(channel: Pick<MatchableChannel, "isActive" | "approvedAt" | "rejectedAt">): boolean {
  return channel.isActive && channel.approvedAt !== null && channel.rejectedAt === null;
}

/** How a place's languages relate to the pool's language. */
export function languageMatchOf(channelLanguages: readonly string[], language: string): LanguageMatch {
  if (channelLanguages.includes(language)) return "exact";
  if (channelLanguages.length === 0) return "any";
  return "other";
}

export function matchesPool(
  channel: MatchableChannel,
  pool: PoolForMatching,
  options: { allLanguages: boolean } = { allLanguages: false },
): boolean {
  if (!isListed(channel)) return false;
  if (!channel.verticalTags.includes(pool.verticalKey)) return false;
  if (options.allLanguages) return true;
  return languageMatchOf(channel.languages, pool.language) !== "other";
}

const LANGUAGE_RANK: Record<LanguageMatch, number> = { exact: 0, any: 1, other: 2 };

/**
 * Board order: a place in the pool's own language first, then places that
 * take any language, then the rest (only present with "All languages").
 * Within a band, higher `sortWeight` first, then name, then id — the id is
 * there so the order is total and the two drivers cannot disagree on a tie.
 */
export function compareForBoard(
  a: { languages: readonly string[]; sortWeight: number; name: string; id: string },
  b: { languages: readonly string[]; sortWeight: number; name: string; id: string },
  language: string,
): number {
  const rank = LANGUAGE_RANK[languageMatchOf(a.languages, language)] - LANGUAGE_RANK[languageMatchOf(b.languages, language)];
  if (rank !== 0) return rank;
  if (a.sortWeight !== b.sortWeight) return b.sortWeight - a.sortWeight;
  const an = a.name.toLowerCase();
  const bn = b.name.toLowerCase();
  if (an !== bn) return an < bn ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
