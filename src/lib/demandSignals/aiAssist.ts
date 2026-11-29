/**
 * ═══════════════════════════════════════════════════════════════════════
 *  235 — THE AI SEAM: AI FIRST, THE VOCABULARY ALWAYS UNDERNEATH
 * ═══════════════════════════════════════════════════════════════════════
 *  The shared free-AI layer (`@/lib/ai`, contract in `ai/contract.ts`) has
 *  two tasks for this feature, defined in `ai/tasks.ts`:
 *
 *    understand_post   language, intent, the exams/subjects/skills in English
 *                      words, and practical cues (timing, teaching language…)
 *    match_campaign    how well the post fits the pool, with reasons
 *
 *  `structured()` returns NULL whenever the layer cannot answer (its flags
 *  off, no key, quota, budget, low confidence, invalid JSON) and never
 *  throws; null means the vocabulary path runs alone, exactly as before.
 *
 *  ⚠️  THE AI EXTENDS REACH; IT NEVER DECIDES CORRECTNESS. Concretely:
 *        · it sees only the excerpt AFTER contact details are stripped;
 *        · the English names it returns are read THROUGH THE VOCABULARY
 *          TABLES — a name that is no concept there adds nothing, so it
 *          cannot invent a topic;
 *        · the Unicode script is a fact it cannot overrule (it may only
 *          settle Hindi against Marathi inside Devanagari, or name the
 *          language of Latin-letter text);
 *        · relevance, the domain-conflict refusal, the "Hindi only" cap, the
 *          opt-out and every privacy rule stay deterministic;
 *        · its score only moves the number (the average of the two), and
 *          its reasons are shown labelled as the AI's, never as fact.
 */
import type { AiUnderstanding } from "@/lib/ai/contract";
import { AI_TASK_DEFINITIONS, matchCampaignUserPrompt } from "@/lib/ai/tasks";
import { DETECTED_LANGUAGES, type DetectedLanguage, type Intent, type TeachingLanguage } from "./vocabulary";
import { analyseText, type CampaignUnderstanding, type FoundConcept, type Understanding } from "./understand";
import type { Vocabulary } from "./vocabularyModel";

export type AiPostView = {
  language: DetectedLanguage | null;
  confidence: "high" | "low";
  intent: Intent;
  concepts: string[];
  requestedLanguage: TeachingLanguage | null;
  urgency: boolean;
  provider: string;
  model: string;
};

export type AiMatchView = { relevant: boolean; fit: number; reasons: string[]; provider: string; model: string };

const INTENTS: Record<string, Intent> = { seeking_help: "seeking", offering_help: "offering" };

function asDetected(tag: string): DetectedLanguage | null {
  const lower = tag.toLowerCase();
  const exact = DETECTED_LANGUAGES.find((d) => d.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split("-")[0] ?? "";
  if (lower.endsWith("-latn") && base === "hi") return "hi-Latn";
  return DETECTED_LANGUAGES.find((d) => d === base) ?? null;
}

/** understand_post. Null when the AI has no answer — never throws. */
export async function aiUnderstandPost(ai: AiUnderstanding | null, excerpt: string, vocab: Vocabulary): Promise<AiPostView | null> {
  if (!ai) return null;
  try {
    const def = AI_TASK_DEFINITIONS.understand_post;
    const res = await ai.structured("understand_post", { system: def.system, user: excerpt }, def.schema);
    if (!res) return null;
    const v = res.value;
    // The AI's English names, read through the DB vocabulary: only concepts
    // the tables know survive.
    const named = analyseText(v.concepts.join(" . "), vocab);
    const cues = analyseText(v.cues.join(" . "), vocab);
    return {
      language: asDetected(v.language),
      confidence: v.confidence >= 0.75 ? "high" : "low",
      intent: INTENTS[v.intent] ?? "unclear",
      concepts: named.concepts.filter((c) => c.kind !== "generic").map((c) => c.key),
      requestedLanguage: cues.requestedLanguage,
      urgency: cues.urgency,
      provider: res.provider,
      model: res.model,
    };
  } catch {
    return null;
  }
}

/** match_campaign. Null when the AI has no answer — never throws. */
export async function aiMatchCampaign(
  ai: AiUnderstanding | null,
  excerpt: string,
  campaign: CampaignUnderstanding,
  campaignTitle: string,
): Promise<AiMatchView | null> {
  if (!ai) return null;
  try {
    const def = AI_TASK_DEFINITIONS.match_campaign;
    const about = campaign.concepts.filter((c) => c.kind !== "generic").map((c) => c.label).join(", ");
    const res = await ai.structured(
      "match_campaign",
      { system: def.system, user: matchCampaignUserPrompt(excerpt, `${campaignTitle}${about ? ` (about: ${about})` : ""}`) },
      def.schema,
    );
    if (!res) return null;
    return {
      relevant: res.value.matches,
      fit: Math.round(Math.max(0, Math.min(1, res.value.score)) * 100),
      reasons: res.value.reasons,
      provider: res.provider,
      model: res.model,
    };
  } catch {
    return null;
  }
}

/** Fold the AI's reading into the vocabulary's, within the rules in the header. */
export function mergeAiUnderstanding(base: Understanding, ai: AiPostView | null, vocab: Vocabulary): Understanding {
  if (!ai) return base;
  const script = base.language.script;
  const lang = ai.language;
  const devanagariChoice = script === "Deva" && (lang === "hi" || lang === "mr");
  const latinChoice = (script === "Latn" || script === "none") && lang !== null && lang !== "und";
  const language =
    lang && (devanagariChoice || latinChoice)
      ? { ...base.language, language: lang, confidence: ai.confidence, evidence: [...base.language.evidence, `AI (${ai.provider}) read it as ${lang}`] }
      : base.language;

  const concepts: FoundConcept[] = [...base.concepts];
  for (const key of ai.concepts) {
    if (concepts.some((c) => c.key === key)) continue;
    const c = vocab.conceptByKey.get(key);
    if (!c) continue;
    concepts.push({ key: c.key, label: c.label, kind: c.kind, families: [...c.families], term: c.label, via: "ai" });
  }

  const intent = ai.intent === "unclear" ? base.intent : ai.intent;
  return {
    ...base,
    language,
    concepts,
    intent,
    intentEvidence: intent === base.intent ? base.intentEvidence : [...base.intentEvidence, `AI (${ai.provider})`],
    requestedLanguage: ai.requestedLanguage ?? base.requestedLanguage,
    urgency: base.urgency || ai.urgency,
  };
}
