/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE ENGINE BEHIND `ai().structured()` — EVERY DEPENDENCY INJECTED
 * ═══════════════════════════════════════════════════════════════════════
 *  One call, in this order, and the first "no" returns null:
 *
 *    1. the task's flag, read platform-wide        off → null, NOTHING written
 *    2. the privacy scrub (privacy.ts)             refused → null
 *    3. the answer cache                           hit → the answer, no budget
 *    4. today's call budget                        spent → null
 *    5. a usable provider with a closed circuit    none → null
 *    6. reserve one call, then the chain in order  every provider failed → null
 *    7. the answer validates against the schema    invalid → next provider, then null
 *
 *  Flags, the store, the provider chain, `fetch`, the clock and `sleep` are
 *  all parameters, so the unit tests run every branch with a FAKE provider
 *  and no network. `index.ts` wires the real ones.
 *
 *  From pr_sentinel's `llm_client.py`:
 *    · the chain stops at the first answer (`collect_all = False`);
 *    · per-provider circuit breakers for an auth failure and for HARD quota
 *      exhaustion, recognised by `isHardQuotaExhausted` exactly as
 *      `_is_hard_quota_exhausted` does;
 *    · three attempts with 2s · 4s backoff capped at 20s, the provider's own
 *      retry hint used instead when it gives one, and the provider skipped
 *      when that hint is longer than the cap.
 *
 *  ⚠️  THREE ADAPTATIONS FOR A SERVER, NOT A BATCH JOB.
 *      pr_sentinel runs once per pull request, so "this provider is out of
 *      quota for the rest of this run" is a natural lifetime. A server runs
 *      for weeks, so a quota circuit REOPENS: after the provider's hint, but
 *      never sooner than a minute (an hour when the message names a per-day
 *      quota). An auth circuit stays open until the process restarts —
 *      which is what changing a key on Render does anyway.
 *      A search cannot wait 26 seconds, so every task has a deadline and no
 *      backoff is slept past it.
 *      And a 4xx other than 408/429 is not retried: the same request will
 *      be refused the same way.
 */
import { createHash } from "node:crypto";
import type { ZodType } from "zod";
import type { AiProviderState, AiResult, AiTask, AiUnderstanding } from "./contract";
import { looksPersonal, normalizeForKey, scrubForProvider, type ScrubRemoved } from "./privacy";
import {
  availability, complete, extractRetryDelaySeconds, isAuthError, isHardQuotaExhausted, parseJsonAnswer,
  ProviderError, resolvedApiKey, type Env, type FetchLike, type ProviderChain, type ResolvedProvider,
} from "./providers";

export const AI_TASKS: readonly AiTask[] = ["understand_post", "expand_query", "match_campaign"];

/** `_LLM_MAX_ATTEMPTS`, `_LLM_BASE_BACKOFF_SECONDS`, `_LLM_MAX_BACKOFF_SECONDS`. */
export const MAX_ATTEMPTS = 3;
export const BASE_BACKOFF_MS = 2_000;
export const MAX_BACKOFF_MS = 20_000;

/** A search is interactive; reading a post is not in anybody's page load. */
export const TASK_DEADLINE_MS: Readonly<Record<AiTask, number>> = {
  expand_query: 4_000,
  understand_post: 15_000,
  match_campaign: 15_000,
};
export const ATTEMPT_TIMEOUT_MS = 12_000;

export const DEFAULT_MAX_AGE_SECONDS = 30 * 86_400;
export const MAX_MAX_AGE_SECONDS = 365 * 86_400;
export const QUOTA_COOLDOWN_MS = 60_000;
export const DAILY_QUOTA_COOLDOWN_MS = 60 * 60_000;

/**
 * An answer that says how sure it is (a numeric `confidence` field) and is
 * less sure than this is not an answer: the caller gets null and uses its
 * deterministic path. It is still cached, so an unclear post is not asked
 * about again tomorrow.
 */
export const MIN_CONFIDENCE = 0.5;

export type AiOutcome =
  | "answered" | "cache_hit" | "flag_off" | "scrub_refused" | "budget_spent" | "low_confidence"
  | "no_provider" | "providers_failed" | "invalid_answer" | "timeout" | "error";

export function belowConfidence(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const c = (value as { confidence?: unknown }).confidence;
  return typeof c === "number" && Number.isFinite(c) && c < MIN_CONFIDENCE;
}

/** What reaches the usage row. `flag_off` never does — off means no writes. */
export type RecordedOutcome = Exclude<AiOutcome, "cache_hit" | "flag_off"> | "stale_cache";

export type AttemptStatus = "ok" | "invalid" | "auth_failed" | "quota_exhausted" | "rate_limited" | "failed" | "timeout";
export type AiAttempt = { provider: string; model: string; attempt: number; status: AttemptStatus; ms: number; detail?: string };

export type AiRunReport<T> = {
  task: AiTask;
  outcome: AiOutcome;
  result: AiResult<T> | null;
  /** Exactly what a provider was — or would have been — sent as the user turn. */
  sent: string | null;
  removed: ScrubRemoved | null;
  /** Why the scrub refused, in words. */
  refusal: string | null;
  attempts: AiAttempt[];
  budget: { used: number; limit: number } | null;
  ms: number;
};

export type CacheHit = { key: string; value: unknown; provider: string; model: string };

export interface AiStorePort {
  /** The first of `keys` with an answer younger than `maxAgeSeconds` — counting the hit — and today's budget position. */
  lookup(input: { task: AiTask; keys: string[]; maxAgeSeconds: number }): Promise<{ hit: CacheHit | null; budget: { used: number; limit: number } }>;
  /** Take one call from today's budget, atomically. */
  reserve(task: AiTask): Promise<{ allowed: boolean; used: number; limit: number }>;
  /** How a call ended. `answered` also stores the answer under `key`. */
  record(input: { task: AiTask; outcome: RecordedOutcome; key?: string; value?: unknown; provider?: string; model?: string }): Promise<void>;
}

/* ── circuit breakers ────────────────────────────────────────────────── */

export type CircuitState = {
  authFailed: boolean;
  /** Epoch ms; the provider is not called before this. */
  openUntil: number;
  openReason: "quota" | "rate" | null;
  lastOutcome: AttemptStatus | null;
  lastError: string | null;
  lastAt: number | null;
};

/** `_PROVIDER_STATE`, keyed `name:model` as `_provider_state_key` is. */
export class Circuits {
  private readonly states = new Map<string, CircuitState>();

  get(p: { name: string; model: string }): CircuitState {
    const key = `${p.name}:${p.model}`;
    let state = this.states.get(key);
    if (!state) {
      state = { authFailed: false, openUntil: 0, openReason: null, lastOutcome: null, lastError: null, lastAt: null };
      this.states.set(key, state);
    }
    return state;
  }

  /** `reset_quota_circuit_breaker()` */
  reset(): void {
    this.states.clear();
  }
}

export type ProviderStatus = {
  name: string;
  model: string;
  kind: ResolvedProvider["kind"];
  state: AiProviderState;
  detail: string;
  local: boolean;
  keyEnv: string | null;
  openUntil: number | null;
  lastOutcome: AttemptStatus | null;
  lastError: string | null;
  lastAt: number | null;
};

export type AiDeps = {
  /** Platform-wide, fails closed. */
  taskEnabled(task: AiTask): Promise<boolean>;
  masterEnabled(): Promise<boolean>;
  store: AiStorePort;
  chain(): ProviderChain;
  env(): Env;
  isProduction: boolean;
  fetch: FetchLike;
  now(): number;
  sleep(ms: number): Promise<void>;
  circuits: Circuits;
  log?(event: string, data: Record<string, unknown>): void;
  /** Tests shorten these; production uses TASK_DEADLINE_MS. */
  deadlines?: Partial<Record<AiTask, number>>;
};

export type RunOptions = {
  cacheKey?: string;
  maxAgeSeconds?: number;
  locale?: string;
  /** Staff test box: ask the provider even when an answer is cached (the answer is still stored). */
  skipCacheRead?: boolean;
};

const SEP = "\u001f";
export const sha256 = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");

/** sha256 of task + model + normalised input — the `ai_answer_cache` key. */
export function cacheKeyFor(input: { task: AiTask; model: string; system: string; user: string; cacheKey?: string | null; locale?: string | null }): string {
  return sha256([
    "v1",
    input.task,
    input.model,
    sha256(normalizeForKey(input.system)),
    input.cacheKey ? `k:${input.cacheKey}` : `u:${normalizeForKey(input.user)}`,
    input.locale ?? "",
  ].join(SEP));
}

const LOCALE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
const validLocale = (locale: string | undefined): string | null =>
  typeof locale === "string" && LOCALE.test(locale.trim()) ? locale.trim() : null;

/** Groq's JSON mode refuses a request whose messages never say "JSON", and every provider does better told plainly. */
export function composeSystem(system: string, locale: string | null): string {
  const lines = [system.trim(), "Reply with one JSON object and nothing else."];
  if (locale) lines.push(`Context: the text most likely comes from someone using the locale "${locale}".`);
  return lines.join("\n\n");
}

const clampAge = (s: number | undefined): number =>
  typeof s === "number" && Number.isFinite(s) ? Math.max(0, Math.min(Math.floor(s), MAX_MAX_AGE_SECONDS)) : DEFAULT_MAX_AGE_SECONDS;

const short = (s: string, n = 300): string => (s.length > n ? `${s.slice(0, n)}…` : s);

type CallOutcome<T> =
  | { kind: "answer"; value: T }
  | { kind: "invalid" }
  | { kind: "failed" }
  | { kind: "deadline" };

export function createAiEngine(deps: AiDeps) {
  const log = (event: string, data: Record<string, unknown>) => {
    try { deps.log?.(event, data); } catch { /* logging never breaks a call */ }
  };

  /** Single flight: concurrent identical calls share one provider phase and spend one budget unit. */
  const inflight = new Map<string, Promise<{ outcome: AiOutcome; raw: unknown; provider: string; model: string; attempts: AiAttempt[]; budget: { used: number; limit: number } | null }>>();

  function providerStatuses(): ProviderStatus[] {
    const env = deps.env();
    const now = deps.now();
    return deps.chain().providers.map((p) => {
      const avail = availability(p, env, deps.isProduction);
      const c = deps.circuits.get(p);
      let state: AiProviderState = avail.state === "usable" ? "ok" : avail.state;
      let detail = avail.detail;
      if (avail.state === "usable" && c.authFailed) {
        state = "auth_failed";
        detail = "the provider refused the key — fix it and restart";
      } else if (avail.state === "usable" && c.openUntil > now) {
        state = "quota_exhausted";
        detail = `${c.openReason === "rate" ? "rate limited" : "over its free quota"} until ${new Date(c.openUntil).toISOString()}`;
      }
      return {
        name: p.name, model: p.model, kind: p.kind, state, detail, local: p.local, keyEnv: p.apiKeyEnv,
        openUntil: c.openUntil > now ? c.openUntil : null,
        lastOutcome: c.lastOutcome, lastError: c.lastError, lastAt: c.lastAt,
      };
    });
  }

  async function callProvider<T>(
    p: ResolvedProvider,
    request: { system: string; user: string },
    schema: ZodType<T>,
    deadline: number,
    attempts: AiAttempt[],
  ): Promise<CallOutcome<T>> {
    const circuit = deps.circuits.get(p);
    const env = deps.env();
    const note = (attempt: number, status: AttemptStatus, started: number, detail?: string) => {
      attempts.push({ provider: p.name, model: p.model, attempt, status, ms: deps.now() - started, ...(detail ? { detail: short(detail) } : {}) });
      circuit.lastOutcome = status;
      circuit.lastAt = deps.now();
      circuit.lastError = status === "ok" ? null : detail ? short(detail, 500) : status;
    };

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const remaining = deadline - deps.now();
      if (remaining <= 0) return { kind: "deadline" };
      const started = deps.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.max(1, Math.min(remaining, ATTEMPT_TIMEOUT_MS)));
      let text: string;
      try {
        text = await complete(p, resolvedApiKey(p, env), request, deps.fetch, controller.signal, deps.now);
      } catch (e) {
        const err = e instanceof ProviderError ? e : new ProviderError(e instanceof Error ? e.message : String(e), null);
        const message = err.message;

        if (err.status === 401 || isAuthError(message)) {
          circuit.authFailed = true;
          note(attempt, "auth_failed", started, message);
          log("ai_provider_auth_error_no_retry", { provider: p.name, model: p.model, error: short(message, 200) });
          return { kind: "failed" };
        }

        if (isHardQuotaExhausted(message)) {
          const hint = extractRetryDelaySeconds(err);
          const perDay = message.toLowerCase().split(" ").join("").includes("perday");
          circuit.openUntil = deps.now() + Math.max((hint ?? 0) * 1000, perDay ? DAILY_QUOTA_COOLDOWN_MS : QUOTA_COOLDOWN_MS);
          circuit.openReason = "quota";
          note(attempt, "quota_exhausted", started, message);
          log("ai_provider_quota_exhausted", { provider: p.name, model: p.model, retry_after_s: hint, error: short(message, 200) });
          return { kind: "failed" };
        }

        const retryable = err.failure !== "empty"
          && (err.status === null || err.status === 408 || err.status === 429 || err.status >= 500);
        if (!retryable || attempt >= MAX_ATTEMPTS) {
          note(attempt, err.failure === "timeout" ? "timeout" : "failed", started, message);
          if (retryable) log("ai_provider_retry_exhausted", { provider: p.name, attempts: attempt, error: short(message, 200) });
          return deps.now() >= deadline ? { kind: "deadline" } : { kind: "failed" };
        }

        let wait = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
        const hint = extractRetryDelaySeconds(err);
        if (hint !== null) {
          if (hint * 1000 > MAX_BACKOFF_MS) {
            // The provider asked for longer than we ever wait: do not ask it again until then.
            circuit.openUntil = deps.now() + hint * 1000;
            circuit.openReason = "rate";
            note(attempt, "rate_limited", started, message);
            log("ai_provider_retry_skipped_provider_delay_too_long", { provider: p.name, provider_delay_s: hint, cap_s: MAX_BACKOFF_MS / 1000 });
            return { kind: "failed" };
          }
          wait = hint * 1000;
        }
        note(attempt, err.failure === "timeout" ? "timeout" : "failed", started, message);
        if (deps.now() + wait >= deadline) return { kind: "deadline" };
        log("ai_provider_retry", { provider: p.name, attempt, wait_ms: wait, error: short(message, 120) });
        await deps.sleep(wait);
        continue;
      } finally {
        clearTimeout(timer);
      }

      const json = parseJsonAnswer(text);
      const parsed = json === undefined ? null : schema.safeParse(json);
      if (!parsed?.success) {
        note(attempt, "invalid", started, json === undefined ? "the answer was not JSON" : "the answer did not match the schema");
        return { kind: "invalid" };
      }
      note(attempt, "ok", started);
      return { kind: "answer", value: parsed.data };
    }
    return { kind: "failed" };
  }

  async function run<T>(
    task: AiTask,
    prompt: { system: string; user: string },
    schema: ZodType<T>,
    opts: RunOptions = {},
  ): Promise<AiRunReport<T>> {
    const started = deps.now();
    const report: AiRunReport<T> = { task, outcome: "error", result: null, sent: null, removed: null, refusal: null, attempts: [], budget: null, ms: 0 };
    const finish = (outcome: AiOutcome, result: AiResult<T> | null = null): AiRunReport<T> => {
      report.outcome = outcome;
      report.result = result;
      report.ms = deps.now() - started;
      return report;
    };
    const record = async (input: Parameters<AiStorePort["record"]>[0]) => {
      try { await deps.store.record(input); } catch (e) {
        log("ai_record_failed", { task, outcome: input.outcome, error: short(String(e), 200) });
      }
    };

    if (!AI_TASKS.includes(task)) return finish("error");

    // 1. The flag. Off returns before anything is read or written.
    let on = false;
    try { on = await deps.taskEnabled(task); } catch { on = false; }
    if (!on) return finish("flag_off");

    // 2. The scrub. The caller's instructions are checked too, never stripped.
    const scrubbed = scrubForProvider(String(prompt?.user ?? ""));
    if (!scrubbed.ok) {
      report.refusal = scrubbed.detail;
      await record({ task, outcome: "scrub_refused" });
      return finish("scrub_refused");
    }
    const systemProblem = looksPersonal(String(prompt?.system ?? ""));
    if (systemProblem) {
      report.refusal = `the instructions contain ${systemProblem}`;
      await record({ task, outcome: "scrub_refused" });
      return finish("scrub_refused");
    }
    report.sent = scrubbed.text;
    report.removed = scrubbed.removed;

    const locale = validLocale(opts.locale);
    const system = composeSystem(String(prompt.system ?? ""), locale);
    const chain = deps.chain();
    const models = [...new Set(chain.providers.map((p) => p.model))];
    const keyFor = (model: string) => cacheKeyFor({ task, model, system: prompt.system, user: scrubbed.text, cacheKey: opts.cacheKey ?? null, locale });
    const keys = models.map(keyFor);

    // 3. The cache — and, in the same round trip, today's budget.
    let lookup: Awaited<ReturnType<AiStorePort["lookup"]>>;
    try {
      lookup = await deps.store.lookup({ task, keys, maxAgeSeconds: opts.skipCacheRead ? 0 : clampAge(opts.maxAgeSeconds) });
    } catch (e) {
      // No store means no budget to enforce: fail closed.
      log("ai_store_unreachable", { task, error: short(String(e), 200) });
      return finish("error");
    }
    report.budget = lookup.budget;
    if (lookup.hit) {
      const parsed = schema.safeParse(lookup.hit.value);
      if (parsed.success) {
        if (belowConfidence(parsed.data)) {
          await record({ task, outcome: "low_confidence" });
          return finish("low_confidence");
        }
        return finish("cache_hit", { value: parsed.data, provider: lookup.hit.provider, model: lookup.hit.model, cached: true });
      }
      // The caller's schema moved on; the stored answer is not one any more.
      await record({ task, outcome: "stale_cache" });
    }

    // 4. The budget, before anything is spent.
    if (lookup.budget.used >= lookup.budget.limit) {
      await record({ task, outcome: "budget_spent" });
      return finish("budget_spent");
    }

    // 5. Somebody to ask.
    const env = deps.env();
    const now = deps.now();
    const usable = chain.providers.filter((p) => {
      if (availability(p, env, deps.isProduction).state !== "usable") return false;
      const c = deps.circuits.get(p);
      return !c.authFailed && c.openUntil <= now;
    });
    if (usable.length === 0) {
      await record({ task, outcome: "no_provider" });
      return finish("no_provider");
    }

    // 6–7. One provider phase per distinct question, however many callers ask it at once.
    const flightKey = sha256([task, normalizeForKey(system), opts.cacheKey ? `k:${opts.cacheKey}` : `u:${normalizeForKey(scrubbed.text)}`].join(SEP));
    let flight = inflight.get(flightKey);
    const leader = !flight;
    if (!flight) {
      flight = (async () => {
        const attempts: AiAttempt[] = [];
        const reservation = await deps.store.reserve(task);
        const budget = { used: reservation.used, limit: reservation.limit };
        if (!reservation.allowed) {
          await record({ task, outcome: "budget_spent" });
          return { outcome: "budget_spent" as AiOutcome, raw: undefined, provider: "", model: "", attempts, budget };
        }
        const deadline = started + (deps.deadlines?.[task] ?? TASK_DEADLINE_MS[task]);
        let sawInvalid = false;
        let hitDeadline = false;
        // The schema only gates the chain; each caller re-validates the shared answer with its own.
        for (const p of usable) {
          const outcome = await callProvider(p, { system, user: scrubbed.text }, schema as ZodType<unknown>, deadline, attempts);
          if (outcome.kind === "answer") {
            const unsure = belowConfidence(outcome.value);
            await record({ task, outcome: unsure ? "low_confidence" : "answered", key: keyFor(p.model), value: outcome.value, provider: p.name, model: p.model });
            return { outcome: (unsure ? "low_confidence" : "answered") as AiOutcome, raw: outcome.value, provider: p.name, model: p.model, attempts, budget };
          }
          if (outcome.kind === "invalid") sawInvalid = true;
          if (outcome.kind === "deadline") { hitDeadline = true; break; }
        }
        const final: AiOutcome = sawInvalid ? "invalid_answer" : hitDeadline ? "timeout" : "providers_failed";
        await record({ task, outcome: final });
        return { outcome: final, raw: undefined, provider: "", model: "", attempts, budget };
      })();
      inflight.set(flightKey, flight);
      void flight.finally(() => inflight.delete(flightKey)).catch(() => undefined);
    }

    let shared: Awaited<typeof flight>;
    try {
      shared = await flight;
    } catch (e) {
      log("ai_provider_phase_failed", { task, error: short(String(e), 200) });
      return finish("error");
    }
    report.attempts = leader ? shared.attempts : [];
    report.budget = shared.budget ?? report.budget;
    if (shared.outcome !== "answered") return finish(shared.outcome);
    const mine = schema.safeParse(shared.raw);
    if (!mine.success) return finish("invalid_answer");
    return finish("answered", { value: mine.data, provider: shared.provider, model: shared.model, cached: false });
  }

  const understanding: AiUnderstanding = {
    async structured<T>(task: AiTask, prompt: { system: string; user: string }, schema: ZodType<T>, opts?: { cacheKey?: string; maxAgeSeconds?: number; locale?: string }) {
      try {
        return (await run(task, prompt, schema, opts ?? {})).result;
      } catch (e) {
        log("ai_structured_threw", { task, error: short(String(e), 200) });
        return null;
      }
    },
    async status() {
      let enabled = false;
      try { enabled = await deps.masterEnabled(); } catch { enabled = false; }
      let providers: ProviderStatus[] = [];
      try { providers = providerStatuses(); } catch { providers = []; }
      return { enabled, providers: providers.map(({ name, model, state }) => ({ name, model, state })) };
    },
  };

  return { ...understanding, run, providerStatuses };
}

export type AiEngine = ReturnType<typeof createAiEngine>;
