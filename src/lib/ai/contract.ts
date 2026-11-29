/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE AI UNDERSTANDING SEAM — FREE PROVIDERS, NEVER A DEPENDENCY
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner's design (4 Oct 2026): the product understands free-form,
 *  multilingual text — a learner's post in Hindi, Hinglish, Bengali or
 *  Tamil; a search like "sql case interviews" that shares no word with the
 *  class it should find — through FREE AI providers, the way
 *  `pr_sentinel` does: a provider chain (Gemini's free tier first, then
 *  other free or local models), per-provider circuit breakers for quota and
 *  auth failures, backoff that honours the provider's retry hint, structured
 *  JSON validated against a schema, and an optional consensus.
 *
 *  ⚠️  THE AI EXTENDS REACH; IT NEVER DECIDES CORRECTNESS. Every caller has
 *      a deterministic path driven by DATABASE vocabulary (seeded tables,
 *      editable by staff — never word lists in code), and uses it whenever
 *      `structured()` returns null. A free tier runs out; the product must
 *      not. Nothing here may be the only way something works.
 *
 *  ⚠️  ONLY PUBLIC TEXT LEAVES THE SYSTEM. Inputs are scrubbed of phone
 *      numbers, emails and handles before any provider sees them, and an
 *      input that still looks personal is refused (null), not sent. Free
 *      tiers may retain prompts; treat every call as published.
 *
 *  This file is the contract only — implementations live beside it.
 */
import type { ZodType } from "zod";

export type AiTask =
  /** Demand signals: a public post → language, intent (asking for help?), exam/topic concepts, cues. */
  | "understand_post"
  /** Search: a query → related concepts and terms, for matches that share no keyword. */
  | "expand_query"
  /** Demand signals: how well a post fits one campaign, with reasons a person can read. */
  | "match_campaign";

export type AiResult<T> = {
  value: T;
  provider: string;
  model: string;
  /** Served from the answer cache: no provider was called. */
  cached: boolean;
};

export type AiProviderState = "ok" | "quota_exhausted" | "auth_failed" | "unconfigured" | "disabled";

export interface AiUnderstanding {
  /**
   * A structured answer validated by `schema`, or NULL when: the layer is
   * switched off (`enableAiUnderstanding`), no provider is configured, every
   * provider is over its free quota or failing, the input fails the privacy
   * scrub, the daily call budget is spent, or the answer does not validate.
   * NEVER throws. A null means "use the deterministic path".
   */
  structured<T>(
    task: AiTask,
    prompt: { system: string; user: string },
    schema: ZodType<T>,
    opts?: { cacheKey?: string; maxAgeSeconds?: number; locale?: string },
  ): Promise<AiResult<T> | null>;

  /** For the admin console and probes: is AI reachable, and which providers are usable now. */
  status(): Promise<{ enabled: boolean; providers: Array<{ name: string; model: string; state: AiProviderState }> }>;
}
