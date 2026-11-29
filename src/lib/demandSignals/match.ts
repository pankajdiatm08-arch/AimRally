/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — DOES THIS POST ASK FOR WHAT THIS POOL OFFERS? A SCORE WITH REASONS.
 * ═══════════════════════════════════════════════════════════════════════
 *  Both sides are read by `understand.ts` into the same concepts, so a post
 *  in Hindi and a pool titled in English are compared concept to concept —
 *  no translation (owner's #15 and #16).
 *
 *  The score is the sum of named parts, every one shown to the organiser
 *  ("BPSC ✓ · Interview ✓ · Asking to learn · Weekend ✓ · posted 2 days
 *  ago"), so nobody is asked to trust a bare number (#100, #132). Weights
 *  are rules, not vocabulary, and live here:
 *
 *    relevance  ≤ 60  the pool's own exam/subject/skill: 35 for the first,
 *                     +10 each further one; a RELATED one (same family —
 *                     UPSC for a BPSC pool): 15; topic 20; stage 15
 *    intent     ≤ 20  asking to learn 20 · offering to teach 12 while the
 *                     pool still needs a partner, else 4 · unclear 4
 *    urgency      5   "this week", "jaldi", "तुरंत"
 *    language   ≤ 10  the pool asks for a language and the post is in it, or
 *                     asks for it. A pool that is "Hindi ONLY" caps a post in
 *                     another language at 30 — never a strong match (#7);
 *                     "Hindi preferred" only boosts (#8)
 *    schedule     5   a shared weekend / evening / …
 *    recency  −20…+5  from when the post was published, if known: a post
 *                     from 18 months ago ranks below yesterday's (#22)
 *    level    −15…0   "beginner" against a pool that is "not for beginners" (#6)
 *
 *  ⚠️  NOT RELEVANT IS A REFUSAL, NOT A LOW SCORE. A post whose exam,
 *      subject or skill shares nothing with the pool's — a popular UPSC
 *      post against a Python pool — is not stored at all, however many
 *      people liked it (#24). Popularity is not an input anywhere.
 */
import type { CampaignUnderstanding, FoundConcept, Understanding } from "./understand";
import { bandOf, LANGUAGE_LABELS, TEACHING_LANGUAGE_LABELS, type DetectedLanguage, type ScoreBand } from "./vocabulary";
import { CONCEPT_WEIGHT, DOMAIN_KINDS } from "./vocabularyModel";

export type MatchedTerm = {
  /** The word in the post — original script — that carried the match. */
  term: string;
  concept: string;
  label: string;
  relation: "same" | "related" | "implied";
  /** When a typo was corrected: what was typed. */
  typed?: string;
};

export type ScoreParts = {
  relevance: number;
  intent: number;
  urgency: number;
  language: number;
  schedule: number;
  recency: number;
  level: number;
};

export type MatchResult = {
  relevant: boolean;
  notRelevantReason: string | null;
  score: number;
  band: ScoreBand;
  matchedTerms: MatchedTerm[];
  /** In reading order, shortest first: what the card prints under "Why it matched". */
  reasons: string[];
  parts: ScoreParts;
  flags: { languageMismatch: boolean; levelMismatch: boolean; domainConflict: boolean; stale: boolean };
};

const DAY_MS = 86_400_000;

const languageFamily = (code: DetectedLanguage | string | null): string | null =>
  code === "hi-Latn" ? "hi" : code === "und" ? null : code;

const teachingLabel = (code: string) => (TEACHING_LANGUAGE_LABELS as Record<string, string>)[code] ?? code;
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function ageLabel(days: number): string {
  if (days < 1) return "posted today";
  if (days < 2) return "posted yesterday";
  if (days < 60) return `posted ${Math.floor(days)} days ago`;
  if (days < 365) return `posted ${Math.floor(days / 30)} months ago`;
  return "posted over a year ago";
}

function labels(concepts: FoundConcept[]): string {
  const unique = [...new Set(concepts.map((c) => c.label))];
  return unique.length <= 2 ? unique.join(" and ") : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

export function matchSignal(
  campaign: CampaignUnderstanding,
  post: Understanding,
  ctx: { postedAt?: string | Date | null; now?: Date } = {},
): MatchResult {
  const now = ctx.now ?? new Date();
  const reasons: string[] = [];
  const campaignByKey = new Map(campaign.concepts.map((c) => [c.key, c]));

  const postTopical = post.concepts.filter((c) => c.kind !== "generic");
  const same = postTopical.filter((c) => campaignByKey.has(c.key));
  const campaignDomain = campaign.concepts.filter((c) => DOMAIN_KINDS.has(c.kind));
  const postDomain = postTopical.filter((c) => DOMAIN_KINDS.has(c.kind));
  const sameDomain = same.filter((c) => DOMAIN_KINDS.has(c.kind));
  const campaignFamilies = new Set(campaignDomain.flatMap((c) => c.families));
  const related = postDomain.filter((c) => !campaignByKey.has(c.key) && c.families.some((f) => campaignFamilies.has(f)));
  const domainConflict =
    postDomain.length > 0 && campaignDomain.length > 0 && sameDomain.length === 0 && related.length === 0;

  /* relevance */
  let relevance = 0;
  if (sameDomain.length > 0) relevance += CONCEPT_WEIGHT[sameDomain[0]!.kind] + 10 * (sameDomain.length - 1);
  if (related.length > 0) relevance += sameDomain.length > 0 ? 5 * Math.min(2, related.length) : 15;
  const sameTopics = same.filter((c) => c.kind === "topic");
  const sameStages = same.filter((c) => c.kind === "stage");
  relevance += CONCEPT_WEIGHT.topic * Math.min(2, sameTopics.length);
  relevance += CONCEPT_WEIGHT.stage * Math.min(2, sameStages.length);
  relevance = Math.min(60, relevance);

  for (const c of [...sameDomain, ...sameTopics, ...sameStages]) reasons.push(`${c.label} ✓`);
  for (const c of related) reasons.push(`Related: ${c.label}`);

  const relevant = relevance > 0 && !domainConflict;
  const pageTopics = campaign.concepts.filter((c) => c.kind !== "generic");
  const notRelevantReason = relevant
    ? null
    : domainConflict
      ? `It is about ${labels(postDomain)}; this pool is about ${labels(campaignDomain)}.`
      : pageTopics.length > 0
        ? `Nothing in it matches what this pool is about (${labels(pageTopics)}).`
        : "This pool's title and track do not name a subject the matcher knows yet, so nothing can be matched to it.";

  /* intent and urgency */
  const intent = post.intent === "seeking" ? 20 : post.intent === "offering" ? (campaign.needsPartner ? 12 : 4) : 4;
  reasons.push(post.intent === "seeking" ? "Asking to learn" : post.intent === "offering" ? "Offering to teach" : "Intent unclear");
  const urgency = post.urgency ? 5 : 0;
  if (urgency) reasons.push("Wants it soon");

  /* language */
  let language = 0;
  let languageMismatch = false;
  const written = languageFamily(post.language.language);
  const rule = campaign.languageRule;
  if (rule) {
    const fits = written === rule.code || post.requestedLanguage === rule.code;
    if (fits) {
      language = 10;
      reasons.push(`${teachingLabel(rule.code)} ✓`);
    } else if (rule.strength === "only" && written !== null) {
      languageMismatch = true;
      reasons.push(`Written in ${LANGUAGE_LABELS[post.language.language]}; this pool is ${teachingLabel(rule.code)} only`);
    }
  } else if (post.requestedLanguage && campaign.mentionedLanguages.includes(post.requestedLanguage)) {
    language = 5;
    reasons.push(`Asks for ${teachingLabel(post.requestedLanguage)}, which this pool mentions`);
  }

  /* schedule */
  const sharedSchedule = post.schedule.filter((s) => campaign.schedule.includes(s));
  const schedule = sharedSchedule.length > 0 ? 5 : 0;
  for (const s of sharedSchedule) reasons.push(`${cap(s)} ✓`);

  /* recency — only when the post's own date is known */
  let recency = 0;
  let stale = false;
  const posted = ctx.postedAt ? new Date(ctx.postedAt) : null;
  if (posted && !Number.isNaN(posted.getTime())) {
    const days = Math.max(0, (now.getTime() - posted.getTime()) / DAY_MS);
    recency = days <= 7 ? 5 : days <= 30 ? 3 : days <= 90 ? 1 : days <= 180 ? 0 : days <= 365 ? -10 : -20;
    stale = recency < 0;
    reasons.push(stale ? `Older post — ${ageLabel(days)}` : cap(ageLabel(days)));
  }

  /* level */
  let level = 0;
  let levelMismatch = false;
  const excluded = campaign.excludedLevels.find((l) => post.levels.includes(l));
  if (excluded) {
    level = -15;
    levelMismatch = true;
    reasons.push(`Asks for ${excluded} level; this pool is not for ${excluded}s`);
  } else if (campaign.levels.includes("advanced") && post.levels.includes("beginner")) {
    level = -10;
    levelMismatch = true;
    reasons.push("Asks for beginner level; this pool is advanced");
  } else if (campaign.levels.includes("beginner") && post.levels.includes("advanced")) {
    level = -5;
    reasons.push("Asks for advanced level; this pool starts from the basics");
  }

  let score = relevance + intent + urgency + language + schedule + recency + level;
  if (!relevant) score = Math.min(score, 15);
  if (languageMismatch) score = Math.min(score, 30);
  score = Math.max(1, Math.min(100, Math.round(score)));

  const matchedTerms: MatchedTerm[] = [...same, ...related].slice(0, 20).map((c) => ({
    term: c.term,
    concept: c.key,
    label: c.label,
    relation: c.via === "implied" ? "implied" : campaignByKey.has(c.key) ? "same" : "related",
    ...(c.typed ? { typed: c.typed } : {}),
  }));

  return {
    relevant,
    notRelevantReason,
    score,
    band: bandOf(score),
    matchedTerms,
    reasons,
    parts: { relevance, intent, urgency, language, schedule, recency, level },
    flags: { languageMismatch, levelMismatch, domainConflict, stale },
  };
}

/** What the panel says a pool is matched on: its topical concepts, generic ones left out. */
export function matchedOn(campaign: CampaignUnderstanding): Array<{ key: string; label: string; kind: string }> {
  return campaign.concepts
    .filter((c) => c.kind !== "generic" && c.via !== "implied")
    .map((c) => ({ key: c.key, label: c.label, kind: c.kind }));
}
