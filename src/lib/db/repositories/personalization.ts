/**
 * 227 — the learner's own switch for personalized ranking, and the classic
 * ranker used while the admin flag is on and the learner has not opted in.
 *
 * Kept apart from `recommendations.ts` on purpose: nothing existing calls
 * this, so nothing existing can change because of it.
 */
import type { LearningRecommendation, PersonalizationChoice } from "../types";
import { assertOk, type Client } from "./support";

type ClientGetter = () => Promise<Client>;

const asChoice = (value: unknown): PersonalizationChoice =>
  value === true ? true : value === false ? false : null;

/** Same mapping as `recommendations.ts`, which keeps its own private. */
function toRecommendation(row: Record<string, unknown>): LearningRecommendation {
  return {
    kind: String(row.kind ?? "session") as LearningRecommendation["kind"],
    entityId: String(row.entity_id ?? ""),
    title: String(row.title ?? ""),
    subtitle: String(row.subtitle ?? ""),
    href: String(row.href ?? "/discover"),
    score: Number(row.score ?? 0),
    rankReasons: Array.isArray(row.rank_reasons) ? row.rank_reasons.map(String) : [],
    metadata: row.metadata && typeof row.metadata === "object" ? row.metadata as Record<string, unknown> : {},
    totalCount: Number(row.total_count ?? 0),
  };
}

export function personalizationRepo(client: ClientGetter) {
  return {
    /**
     * `null` means never chosen — including "no preferences row at all".
     *
     * ⚠️  FILTERED BY USER EXPLICITLY, NOT ONLY BY RLS. Postgres would scope
     *     this to the caller through `recommendation_prefs_owner`, but the
     *     mock driver does not enforce RLS by default and `maybeSingle()`
     *     there returns the FIRST row in the table — somebody else's choice.
     */
    async myChoice(userId: string): Promise<PersonalizationChoice> {
      const sb = await client();
      const { data, error } = await sb
        .from("recommendation_preferences")
        .select("personalized")
        .eq("user_id", userId)
        .maybeSingle();
      assertOk(error);
      return asChoice((data as { personalized?: unknown } | null)?.personalized);
    },

    /** Writes the caller's own row only; the RPC takes no user id. */
    async setChoice(personalized: PersonalizationChoice): Promise<PersonalizationChoice> {
      const sb = await client();
      const { data, error } = await sb.rpc("set_recommendation_personalization", { p_personalized: personalized });
      assertOk(error);
      return asChoice(data);
    },

    /** Explicit search, classic ranking — 171's explore with the hyper branch removed. */
    async listExploreClassic(input: { query: string | null; vertical: string | null; language: string | null; limit: number; offset: number }): Promise<LearningRecommendation[]> {
      const sb = await client();
      const { data, error } = await sb.rpc("recommend_learning_feed_explore_classic", {
        p_query: input.query, p_vertical: input.vertical, p_language: input.language, p_limit: input.limit, p_offset: input.offset,
      });
      assertOk(error);
      return ((data ?? []) as Record<string, unknown>[]).map(toRecommendation);
    },
  };
}
