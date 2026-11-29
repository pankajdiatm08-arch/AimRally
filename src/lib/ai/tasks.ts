/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE THREE TASKS — A SCHEMA AND AN INSTRUCTION EACH, AND NO VOCABULARY
 * ═══════════════════════════════════════════════════════════════════════
 *  Callers may pass their own prompt and schema to `ai().structured()`;
 *  these are the defaults, and what the staff "test a prompt" box runs.
 *
 *  ⚠️  NO WORD LISTS HERE. The owner's no-hardcoding rule is about
 *      VOCABULARY — exam names, topic names, words in any language — and
 *      those live in seeded, staff-editable tables (search synonyms, the
 *      demand vocabulary). These prompts are instructions: they say what to
 *      return and in which shape, never which exams or words exist. A prompt
 *      that starts listing examples has started hardcoding vocabulary.
 *
 *  Every list in every schema is bounded and every string is short: a free
 *  model that rambles produces an INVALID answer (null), not a long one.
 */
import { z } from "zod";
import type { AiTask } from "./contract";

const phrase = z.string().trim().min(1).max(80);
/** BCP 47-ish: `hi`, `bn`, `ta`, `en`, and `hi-Latn` for Hindi written in Latin letters. */
const languageTag = z.string().trim().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/);

export const understandPostSchema = z.object({
  language: languageTag,
  intent: z.enum(["seeking_help", "offering_help", "discussion", "other"]),
  isAskingForHelp: z.boolean(),
  concepts: z.array(phrase).max(12),
  cues: z.array(phrase).max(12),
  confidence: z.number().min(0).max(1),
});
export type UnderstoodPost = z.infer<typeof understandPostSchema>;

/**
 * Every task reports `confidence`. Below MIN_CONFIDENCE (engine.ts) the
 * engine returns null, so an unsure model never changes what a person sees.
 */
export const expandQuerySchema = z.object({
  concepts: z.array(phrase).max(10),
  terms: z.array(phrase).max(20),
  language: languageTag.optional(),
  confidence: z.number().min(0).max(1),
});
export type ExpandedQuery = z.infer<typeof expandQuerySchema>;

export const matchCampaignSchema = z.object({
  score: z.number().min(0).max(1),
  matches: z.boolean(),
  reasons: z.array(z.string().trim().min(1).max(240)).max(4),
  confidence: z.number().min(0).max(1),
});
export type CampaignMatch = z.infer<typeof matchCampaignSchema>;

const NEVER_PERSONAL =
  "Never put a person's name, username, phone number, email address or a link in any field.";

export const UNDERSTAND_POST_SYSTEM = [
  "You read one public post that someone wrote on another platform. It may be in an Indian language, in English, or in a mix of languages written in Latin letters.",
  "Work out what the writer wants and return JSON with exactly these fields:",
  '"language": the BCP 47 code of the post\'s main language; add "-Latn" when an Indian language is written in Latin letters.',
  '"intent": "seeking_help" when the writer asks to be taught, guided, mentored or to find a study group; "offering_help" when they offer to teach; "discussion" for opinions and news; otherwise "other".',
  '"isAskingForHelp": true only when intent is "seeking_help".',
  '"concepts": up to 12 short English names, in lowercase, of the exams, subjects, skills or job roles the post is about. Use the names a learner would search for.',
  '"cues": up to 12 short English phrases for practical needs the post states: timing, format, level, budget, language of teaching, urgency.',
  '"confidence": from 0 to 1, how sure you are about intent and concepts.',
  "If the post is not about learning, use intent \"other\" and empty lists.",
  NEVER_PERSONAL,
].join("\n");

export const EXPAND_QUERY_SYSTEM = [
  "You help the search of a group-learning marketplace. A person typed a short query, possibly in an Indian language or in a mix of languages written in Latin letters.",
  "Return JSON with exactly these fields, so that classes sharing no word with the query can still be found:",
  '"concepts": up to 10 short English names, in lowercase, of the skills, exams, subjects or job roles the person is looking for.',
  '"terms": up to 20 short lowercase English words or phrases that a class title or description about that need would use instead of the query\'s own words: synonyms, the broader and narrower topics, and abbreviations spelled out. Do not repeat the query\'s own words.',
  '"language": the BCP 47 code of the query.',
  '"confidence": from 0 to 1, how sure you are what the person is looking for.',
  "Leave the lists empty when the query is not about learning anything.",
  NEVER_PERSONAL,
].join("\n");

export const MATCH_CAMPAIGN_SYSTEM = [
  "You judge whether a public post from another platform is asking for what one group class offers. The message has two parts, POST and CLASS.",
  "Return JSON with exactly these fields:",
  '"score": from 0 to 1, how well the class answers what the post asks for.',
  '"matches": true when the post asks for help and the class gives that help, and the score is at least 0.6.',
  '"reasons": up to 4 short plain-English sentences an organiser can read, each naming what the post and the class agree or differ on: exam or subject, level, language, timing, format or price.',
  '"confidence": from 0 to 1, how sure you are of the score.',
  NEVER_PERSONAL,
].join("\n");

/** The user turn for `match_campaign`. Both parts go through the scrub together. */
export function matchCampaignUserPrompt(post: string, campaign: string): string {
  return `POST:\n${post.trim()}\n\nCLASS:\n${campaign.trim()}`;
}

export type AiTaskDefinition<T> = { system: string; schema: z.ZodType<T>; label: string; flag: string };

/** One flag per AREA, so the owner can switch search or demand off alone. */
export const AI_MASTER_FLAG = "enableAiUnderstanding";
export const AI_SEARCH_FLAG = "enableAiSearchUnderstanding";
export const AI_DEMAND_FLAG = "enableAiDemandUnderstanding";

export const AI_TASK_FLAG: Readonly<Record<AiTask, string>> = {
  expand_query: AI_SEARCH_FLAG,
  understand_post: AI_DEMAND_FLAG,
  match_campaign: AI_DEMAND_FLAG,
};

export const AI_TASK_DEFINITIONS: {
  understand_post: AiTaskDefinition<UnderstoodPost>;
  expand_query: AiTaskDefinition<ExpandedQuery>;
  match_campaign: AiTaskDefinition<CampaignMatch>;
} = {
  understand_post: { system: UNDERSTAND_POST_SYSTEM, schema: understandPostSchema, label: "Understand a post", flag: AI_DEMAND_FLAG },
  expand_query: { system: EXPAND_QUERY_SYSTEM, schema: expandQuerySchema, label: "Expand a search", flag: AI_SEARCH_FLAG },
  match_campaign: { system: MATCH_CAMPAIGN_SYSTEM, schema: matchCampaignSchema, label: "Match a post to a class", flag: AI_DEMAND_FLAG },
};
