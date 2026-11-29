/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — ONE POST IN, ONE STORABLE SIGNAL (OR ONE SENTENCE SAYING WHY NOT)
 * ═══════════════════════════════════════════════════════════════════════
 *  Every way a signal arrives — pasted by an organiser, imported by staff,
 *  brought in by a connector — goes through this one function, in this
 *  order, so a CSV row cannot skip a rule a pasted post must pass:
 *
 *    1. the link        validated and made canonical; a person is refused
 *    2. the words       contact details stripped, or the post refused
 *    3. the language    written in, and asked to be taught in, kept apart
 *    4. the match       concepts, intent, score and the reasons for it
 *    5. relevance       a post about something else is refused, not stored
 *
 *  Pure: the vocabulary, the pool and the clock are passed in. The database
 *  re-checks the shape of everything this produces (migration 235).
 */
import { bandOf, languageLabel, LINKLESS_PLATFORMS, isDemandPlatform, type DemandPlatform, type ScoreBand } from "./vocabulary";
import type { AiUnderstanding } from "@/lib/ai/contract";
import { aiMatchCampaign, aiUnderstandPost, mergeAiUnderstanding, type AiMatchView, type AiPostView } from "./aiAssist";
import { matchSignal, type MatchResult, type MatchedTerm } from "./match";
import { sanitiseExcerpt, type RemovedKind } from "./privacy";
import { analyseText, postOptionsFor, type CampaignUnderstanding, type Synonym, type Understanding } from "./understand";
import { parseSourceLink } from "./urls";
import type { Vocabulary } from "./vocabularyModel";

export type SignalInput = {
  /** The post's own https address. Absent only for a WhatsApp message, which has none. */
  url?: string | null;
  /** Needed only when there is no link; otherwise read from the link. */
  platform?: string | null;
  /** The words of the post, as copied. */
  text: string;
  /** When the post was published, if the organiser knows. */
  postedAt?: string | null;
};

/** Exactly what `demand_signal_add` / `demand_signal_import` accept as `p_signal`. */
export type SignalRow = {
  platform: DemandPlatform;
  source_url: string | null;
  source_external_id: string | null;
  excerpt: string;
  language: string;
  language_confidence: "high" | "low";
  script: string;
  requested_language: string | null;
  intent: string;
  matched_terms: Array<{ term: string; concept: string; label: string; relation: MatchedTerm["relation"] }>;
  score: number;
  score_parts: Record<string, unknown>;
  opt_out: boolean;
  posted_at: string | null;
};

export type PreparedSignal = {
  row: SignalRow;
  match: MatchResult;
  understanding: Understanding;
  removed: RemovedKind[];
  truncated: boolean;
  band: ScoreBand;
};

export type PrepareRefusal = {
  code: string;
  message: string;
  status: number;
  /** For NOT_RELEVANT: what the post was read as, so the organiser sees why. */
  detail?: Record<string, unknown>;
};

export type PrepareOutcome = { ok: true; signal: PreparedSignal } | ({ ok: false } & PrepareRefusal);

const MAX_AGE_MS = 10 * 365 * 86_400_000;

export function prepareSignal(
  input: SignalInput,
  campaign: CampaignUnderstanding,
  vocab: Vocabulary,
  opts: { synonyms?: ReadonlyArray<Synonym>; now?: Date; aiPost?: AiPostView | null; aiMatch?: AiMatchView | null } = {},
): PrepareOutcome {
  const now = opts.now ?? new Date();

  /* 1. the link */
  let platform: DemandPlatform;
  let sourceUrl: string | null = null;
  let externalId: string | null = null;
  const url = (input.url ?? "").trim();
  if (url) {
    const parsed = parseSourceLink(url);
    if (!parsed.ok) return { ok: false, code: parsed.problem.code, message: parsed.problem.message, status: 422 };
    platform = parsed.link.platform;
    sourceUrl = parsed.link.url;
    externalId = parsed.link.externalId;
    if (input.platform && isDemandPlatform(input.platform) && input.platform !== platform && input.platform !== "web") {
      return {
        ok: false,
        code: "VALIDATION_FAILED",
        message: `That link is a ${platform === "web" ? "website" : platform} address, not ${input.platform}. Leave the platform to the link.`,
        status: 422,
      };
    }
  } else {
    const p = input.platform ?? "";
    if (!isDemandPlatform(p) || !LINKLESS_PLATFORMS.includes(p)) {
      return {
        ok: false,
        code: "VALIDATION_FAILED",
        message: "Paste the link to the post, so you can open the original later. Only a WhatsApp message may be added without one.",
        status: 422,
      };
    }
    platform = p;
  }

  /* posted date: optional, never in the future, never absurdly old */
  let postedAt: string | null = null;
  if (input.postedAt) {
    const d = new Date(input.postedAt);
    if (Number.isNaN(d.getTime())) {
      return { ok: false, code: "VALIDATION_FAILED", message: "That date could not be read.", status: 422 };
    }
    if (d.getTime() > now.getTime() + 86_400_000) {
      return { ok: false, code: "VALIDATION_FAILED", message: "The post cannot have been published in the future.", status: 422 };
    }
    if (now.getTime() - d.getTime() > MAX_AGE_MS) {
      return { ok: false, code: "VALIDATION_FAILED", message: "That date is more than ten years ago.", status: 422 };
    }
    postedAt = d.toISOString();
  }

  /* 2. the words */
  const clean = sanitiseExcerpt(input.text, vocab);
  if (!clean.ok) return { ok: false, code: clean.code, message: clean.message, status: 422, detail: { findings: clean.findings } };

  /* 3 + 4. the language and the match — the AI's reading folded in when there is one */
  const understanding = mergeAiUnderstanding(
    analyseText(clean.excerpt, vocab, postOptionsFor(campaign, opts.synonyms)),
    opts.aiPost ?? null,
    vocab,
  );
  const match = withAiFit(matchSignal(campaign, understanding, { postedAt, now }), opts.aiMatch ?? null);

  /* 5. relevance */
  if (!match.relevant) {
    return {
      ok: false,
      code: "NOT_RELEVANT",
      message: `This post does not ask for what this pool offers. ${match.notRelevantReason ?? ""}`.trim(),
      status: 422,
      detail: {
        language: understanding.language.language,
        read_as: understanding.concepts.filter((c) => c.kind !== "generic").map((c) => c.label),
        pool_is_about: campaign.concepts.filter((c) => c.kind !== "generic").map((c) => c.label),
      },
    };
  }

  const row: SignalRow = {
    platform,
    source_url: sourceUrl,
    source_external_id: externalId,
    excerpt: clean.excerpt,
    language: understanding.language.language,
    language_confidence: understanding.language.confidence,
    script: understanding.language.script,
    requested_language: understanding.requestedLanguage,
    intent: understanding.intent,
    matched_terms: match.matchedTerms.map(({ term, concept, label, relation }) => ({ term, concept, label, relation })),
    score: match.score,
    score_parts: {
      ...match.parts,
      band: match.band,
      reasons: match.reasons,
      language_evidence: understanding.language.evidence,
      language_label: languageLabel(understanding.language.language),
      corrections: understanding.corrections,
      resolved: understanding.resolved,
      ambiguous: understanding.ambiguous,
      schedule: understanding.schedule,
      levels: understanding.levels,
      removed: clean.removed,
      ...(opts.aiPost || opts.aiMatch
        ? { ai: { provider: (opts.aiPost ?? opts.aiMatch)!.provider, model: (opts.aiPost ?? opts.aiMatch)!.model, fit: opts.aiMatch?.fit ?? null } }
        : {}),
    },
    opt_out: understanding.optOut,
    posted_at: postedAt,
  };

  return {
    ok: true,
    signal: { row, match, understanding, removed: clean.removed, truncated: clean.truncated, band: match.band },
  };
}

/**
 * The AI's fit moves the score — the average of the two — but never the
 * verdict: a post the rules call not relevant stays not relevant, and the
 * "Hindi only" cap still holds. Its reasons are shown as the AI's.
 */
function withAiFit(match: MatchResult, ai: AiMatchView | null): MatchResult {
  if (!ai || !match.relevant) return match;
  let score = Math.round((match.score + ai.fit) / 2);
  if (match.flags.languageMismatch) score = Math.min(score, 30);
  score = Math.max(1, Math.min(100, score));
  return {
    ...match,
    score,
    band: bandOf(score),
    reasons: [...match.reasons, ...ai.reasons.slice(0, 2).map((r) => `AI: ${r}`)],
  };
}

/**
 * The same pipeline with the AI asked first. The AI sees the excerpt only
 * after contact details are stripped; with `ai` null this is exactly
 * `prepareSignal`.
 */
export async function prepareSignalWithAi(
  input: SignalInput,
  campaign: CampaignUnderstanding,
  campaignTitle: string,
  vocab: Vocabulary,
  opts: { ai: AiUnderstanding | null; synonyms?: ReadonlyArray<Synonym>; now?: Date },
): Promise<PrepareOutcome> {
  if (!opts.ai) return prepareSignal(input, campaign, vocab, opts);
  const clean = sanitiseExcerpt(input.text, vocab);
  if (!clean.ok) return prepareSignal(input, campaign, vocab, opts);
  const [aiPost, aiMatch] = await Promise.all([
    aiUnderstandPost(opts.ai, clean.excerpt, vocab),
    aiMatchCampaign(opts.ai, clean.excerpt, campaign, campaignTitle),
  ]);
  return prepareSignal(input, campaign, vocab, { ...opts, aiPost, aiMatch });
}