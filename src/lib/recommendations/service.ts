import { DataError, store } from "@/lib/db";
import { isEnabled } from "@/lib/config/flags";
import { personalizedLearningRecommendations, type RecommendationsPage } from "./personalized";
import { splitSections } from "./sections";

export async function learningRecommendations(input: {
  query: string | null;
  vertical: string | null;
  language: string | null;
  page: number;
  limit: number;
}): Promise<RecommendationsPage> {
  if (!(await isEnabled("enableSmartRecommendations"))) return { items: [], page: input.page, limit: input.limit, total: 0, pages: 0 };

  const automatic = !input.query?.trim() && !input.vertical;
  const hyper = await isEnabled("enableHyperPersonalRecommendations");
  // 227: admin ON → the learner's own switch decides, in its own module. Admin OFF → everything below, unchanged.
  if (hyper) return personalizedLearningRecommendations(input);
  const strict = await isEnabled("enableStrictDomainRecommendations");
  const repository = store().recommendations;

  // Platform-selected cards fail closed. No cross-domain filler is shown when either
  // personalization or its domain guardrail is disabled. Explicit user search remains broad.
  if (automatic && (!hyper || !strict)) return { items: [], page: input.page, limit: input.limit, total: 0, pages: 0 };

  const useTone = hyper && await isEnabled("enableRecommendationIntentTone");
  const useBehavior = hyper && await isEnabled("enableRecommendationBehaviorSignals");
  const common = { query: input.query, vertical: input.vertical, language: input.language, limit: input.limit, offset: (input.page - 1) * input.limit };
  // Explicit search goes through the exploration-mix layer (117) rather
  // than calling _hyper/base directly — it decides internally whether
  // there is anything to mix (a resolvable focus, an opt-in learner, a
  // non-zero configured ratio) and falls through to the exact old
  // behaviour otherwise, so this is safe to call unconditionally.
  const rows = automatic
    ? await repository.listStrict({ ...common, useTone, useBehavior })
    : await repository.listExplore({ ...common, useTone, useBehavior });
  // 249: never a section row in `items`, whichever path produced it.
  const { main: items, sections } = splitSections(rows);

  const total = items[0]?.totalCount ?? 0;
  return { items, page: input.page, limit: input.limit, total, pages: total === 0 ? 0 : Math.ceil(total / input.limit), sections };
}

export async function rememberLearningSearch(input: {
  query: string;
  vertical: string | null;
  language: string | null;
  shareWithCircles: boolean;
}): Promise<string> {
  if (!(await isEnabled("enableSmartRecommendations"))) throw new DataError("FEATURE_DISABLED");
  return store().recommendations.recordSearch(input);
}
