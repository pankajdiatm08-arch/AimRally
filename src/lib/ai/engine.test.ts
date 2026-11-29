import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { AiTask } from "./contract";
import {
  Circuits, createAiEngine, DAILY_QUOTA_COOLDOWN_MS, QUOTA_COOLDOWN_MS,
  type AiDeps, type AiStorePort, type CacheHit, type RecordedOutcome,
} from "./engine";
import { providerChain, type Env, type FetchLike, type FetchResponse } from "./providers";
import { AI_TASK_DEFINITIONS, expandQuerySchema } from "./tasks";

/**
 * The engine with every dependency FAKED: the flags, the store, the provider
 * chain, `fetch`, the clock and `sleep`. Nothing here reaches a network —
 * the chain points at `*.test` hosts that only the fake fetch answers.
 */

const ANSWER = { concepts: ["product analytics"], terms: ["sql", "case interview"], language: "en", confidence: 0.9 };
const SYSTEM = AI_TASK_DEFINITIONS.expand_query.system;

/** Three providers in a fixed order, on hosts no real resolver knows. */
const ENV: Env = {
  AI_PROVIDERS_JSON: JSON.stringify([
    { name: "first", model: "gemini/gemini-2.5-flash-lite", api_key_env: "FAKE_KEY_ONE", base_url: "http://first.test" },
    { name: "second", model: "gemini/gemini-2.5-flash", api_key_env: "FAKE_KEY_ONE", base_url: "http://second.test" },
    { name: "third", model: "groq/llama-3.3-70b-versatile", api_key_env: "FAKE_KEY_TWO", base_url: "http://third.test" },
  ]),
  FAKE_KEY_ONE: "key-one",
  FAKE_KEY_TWO: "key-two",
};

const STATUS_TEXT: Record<number, string> = { 200: "OK", 400: "Bad Request", 401: "Unauthorized", 429: "Too Many Requests", 500: "Internal Server Error", 503: "Service Unavailable" };

function respond(status: number, body: unknown, headers: Record<string, string> = {}): FetchResponse {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: STATUS_TEXT[status] ?? "",
    headers: { get: (name) => lower[name.toLowerCase()] ?? null },
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  };
}

/** What Gemini's generateContent returns, with the model's text inside. */
const geminiText = (text: string) => respond(200, { candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }] });
const geminiJson = (value: unknown) => geminiText(JSON.stringify(value));
const openAiJson = (value: unknown) => respond(200, { choices: [{ message: { role: "assistant", content: JSON.stringify(value) } }] });

/** Gemini's real free-tier refusal shape: a per-day quota, with a RetryInfo. */
const GEMINI_DAILY_QUOTA = {
  error: {
    code: 429,
    message: "You exceeded your current quota, please check your plan and billing details.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-2.5-flash-lite\nPlease retry in 41.37s.",
    status: "RESOURCE_EXHAUSTED",
    details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "41s" },
    ],
  },
};
const GEMINI_BAD_KEY = { error: { code: 400, message: "API key not valid. Please pass a valid API key.", status: "INVALID_ARGUMENT" } };

type Sent = { url: string; host: string; body: Record<string, unknown>; headers: Record<string, string> };
type Handler = (sent: Sent, n: number, signal: AbortSignal | undefined) => FetchResponse | Promise<FetchResponse>;

function fakeFetch(handler: Handler) {
  const calls: Sent[] = [];
  const fetch: FetchLike = async (url, init) => {
    const sent: Sent = { url, host: new URL(url).host, body: JSON.parse(init.body) as Record<string, unknown>, headers: init.headers };
    calls.push(sent);
    return handler(sent, calls.length, init.signal);
  };
  return { fetch, calls };
}

type StoreCall = { fn: "lookup" | "reserve" | "record"; input: unknown };

function fakeStore(opts: { used?: number; limit?: number; refuseReserve?: boolean; preload?: CacheHit[] } = {}) {
  const calls: StoreCall[] = [];
  const cache = new Map<string, CacheHit>((opts.preload ?? []).map((h) => [h.key, h]));
  const recorded: Array<{ task: AiTask; outcome: RecordedOutcome; key?: string; value?: unknown; provider?: string }> = [];
  let used = opts.used ?? 0;
  const limit = opts.limit ?? 100;
  const store: AiStorePort = {
    async lookup(input) {
      calls.push({ fn: "lookup", input });
      const key = input.maxAgeSeconds > 0 ? input.keys.find((k) => cache.has(k)) : undefined;
      return { hit: key ? cache.get(key) ?? null : null, budget: { used, limit } };
    },
    async reserve(task) {
      calls.push({ fn: "reserve", input: task });
      if (opts.refuseReserve || used >= limit) return { allowed: false, used, limit };
      used += 1;
      return { allowed: true, used, limit };
    },
    async record(input) {
      calls.push({ fn: "record", input });
      recorded.push(input);
      if ((input.outcome === "answered" || input.outcome === "low_confidence") && input.key) {
        cache.set(input.key, { key: input.key, value: input.value, provider: input.provider ?? "", model: input.model ?? "" });
      }
    },
  };
  return { store, calls, cache, recorded, used: () => used };
}

function harness(handler: Handler, over: Partial<AiDeps> = {}, storeOpts: Parameters<typeof fakeStore>[0] = {}) {
  const clock = { t: 1_000_000 };
  const sleeps: number[] = [];
  const logs: string[] = [];
  const net = fakeFetch(handler);
  const db = fakeStore(storeOpts);
  const circuits = new Circuits();
  const deps: AiDeps = {
    taskEnabled: async () => true,
    masterEnabled: async () => true,
    store: db.store,
    chain: () => providerChain(ENV),
    env: () => ENV,
    isProduction: false,
    fetch: net.fetch,
    now: () => clock.t,
    sleep: async (ms) => { sleeps.push(ms); clock.t += ms; },
    circuits,
    log: (event) => { logs.push(event); },
    ...over,
  };
  const engine = createAiEngine(deps);
  const ask = (user = "sql case interviews", task: AiTask = "expand_query") =>
    engine.run(task, { system: SYSTEM, user }, expandQuerySchema);
  return { engine, ask, net, db, clock, sleeps, logs, circuits };
}

describe("the provider chain", () => {
  it("asks providers in the configured order and stops at the first answer", async () => {
    const h = harness((s) => (s.host === "first.test" ? respond(400, { error: { message: "bad request" } }) : geminiJson(ANSWER)));
    const report = await h.ask();
    expect(report.outcome).toBe("answered");
    expect(report.result).toMatchObject({ provider: "second", model: "gemini/gemini-2.5-flash", cached: false });
    expect(h.net.calls.map((c) => c.host)).toEqual(["first.test", "second.test"]);
    expect(h.net.calls[0]?.url).toBe("http://first.test/v1beta/models/gemini-2.5-flash-lite:generateContent");
  });

  it("falls through to an OpenAI-compatible provider when both Gemini models fail", async () => {
    const h = harness((s) => (s.host === "third.test" ? openAiJson(ANSWER) : respond(400, { error: { message: "nope" } })));
    const report = await h.ask();
    expect(report.result?.provider).toBe("third");
    expect(h.net.calls.map((c) => c.host)).toEqual(["first.test", "second.test", "third.test"]);
    expect(h.net.calls[2]?.url).toBe("http://third.test/chat/completions");
    expect(h.net.calls[2]?.headers.authorization).toBe("Bearer key-two");
  });

  it("every provider failing is null, recorded once as providers_failed", async () => {
    const h = harness(() => respond(400, { error: { message: "nope" } }));
    const report = await h.ask();
    expect(report.result).toBeNull();
    expect(report.outcome).toBe("providers_failed");
    expect(h.db.recorded.map((r) => r.outcome)).toEqual(["providers_failed"]);
  });

  it("no configured key means no provider: null without a single request", async () => {
    const h = harness(() => geminiJson(ANSWER), { env: () => ({ AI_PROVIDERS_JSON: ENV.AI_PROVIDERS_JSON }) });
    const report = await h.ask();
    expect(report.outcome).toBe("no_provider");
    expect(h.net.calls).toHaveLength(0);
  });
});

describe("circuit breakers", () => {
  it("an auth failure opens that provider's circuit until restart, and the chain moves on", async () => {
    const h = harness((s) => (s.host === "first.test" ? respond(400, GEMINI_BAD_KEY) : geminiJson(ANSWER)));
    expect((await h.ask("first question")).result?.provider).toBe("second");
    expect(h.logs).toContain("ai_provider_auth_error_no_retry");

    // A day later, a different question: the refused key is still not used.
    h.clock.t += 86_400_000;
    await h.ask("second question");
    expect(h.net.calls.map((c) => c.host)).toEqual(["first.test", "second.test", "second.test"]);
    const first = h.engine.providerStatuses().find((p) => p.name === "first");
    expect(first?.state).toBe("auth_failed");
  });

  it("an HTTP 401 opens the auth circuit without a retry", async () => {
    const h = harness((s) => (s.host === "first.test" ? respond(401, "Unauthorized") : geminiJson(ANSWER)));
    await h.ask();
    expect(h.net.calls.filter((c) => c.host === "first.test")).toHaveLength(1);
    expect(h.sleeps).toEqual([]);
    expect(h.circuits.get({ name: "first", model: "gemini/gemini-2.5-flash-lite" }).authFailed).toBe(true);
  });

  it("Gemini's per-day free-tier 429 opens the quota circuit for at least an hour, then it closes", async () => {
    const h = harness((s) => (s.host === "first.test" ? respond(429, GEMINI_DAILY_QUOTA) : geminiJson(ANSWER)));
    const report = await h.ask("question one");
    expect(report.result?.provider).toBe("second");
    expect(report.attempts[0]).toMatchObject({ provider: "first", status: "quota_exhausted", attempt: 1 });
    expect(h.sleeps).toEqual([]); // hard quota is never retried
    const opened = h.circuits.get({ name: "first", model: "gemini/gemini-2.5-flash-lite" });
    expect(opened.openReason).toBe("quota");
    expect(opened.openUntil - h.clock.t).toBe(DAILY_QUOTA_COOLDOWN_MS);
    expect(h.engine.providerStatuses().find((p) => p.name === "first")?.state).toBe("quota_exhausted");

    // Inside the hour the provider is skipped entirely…
    h.clock.t += DAILY_QUOTA_COOLDOWN_MS - 1;
    await h.ask("question two");
    expect(h.net.calls.filter((c) => c.host === "first.test")).toHaveLength(1);
    // …and after it, asked again.
    h.clock.t += 2;
    await h.ask("question three");
    expect(h.net.calls.filter((c) => c.host === "first.test")).toHaveLength(2);
  });

  it("a per-minute quota error with a long hint opens for the hint, never less than a minute", async () => {
    const perMinute = { error: { code: 429, message: "Quota exceeded for quota metric 'Generate Content API requests per minute'. Please retry in 90s.", status: "RESOURCE_EXHAUSTED" } };
    const h = harness((s) => (s.host === "first.test" ? respond(429, perMinute) : geminiJson(ANSWER)));
    await h.ask();
    const c = h.circuits.get({ name: "first", model: "gemini/gemini-2.5-flash-lite" });
    expect(c.openUntil - h.clock.t).toBe(90_000);
    expect(90_000).toBeGreaterThan(QUOTA_COOLDOWN_MS);
  });
});

describe("the retry hint", () => {
  it("a 429 that is not a hard quota waits exactly the provider's hint, then retries the same provider", async () => {
    const h = harness((s, n) => (n === 1 ? respond(429, { error: { message: "Rate limit reached. Please retry in 3s." } }) : geminiJson(ANSWER)), { deadlines: { expand_query: 15_000 } });
    const report = await h.ask();
    expect(report.outcome).toBe("answered");
    expect(h.sleeps).toEqual([3_000]);
    expect(h.net.calls.map((c) => c.host)).toEqual(["first.test", "first.test"]);
  });

  it("a Retry-After header is the hint too", async () => {
    const h = harness((s, n) => (n === 1 ? respond(503, "overloaded", { "Retry-After": "5" }) : geminiJson(ANSWER)), { deadlines: { expand_query: 15_000 } });
    await h.ask();
    expect(h.sleeps).toEqual([5_000]);
  });

  it("without a hint the backoff is 2s then 4s, over three attempts", async () => {
    const h = harness((s, n) => (n <= 2 ? respond(503, "overloaded") : geminiJson(ANSWER)), { deadlines: { expand_query: 15_000 } });
    const report = await h.ask();
    expect(report.outcome).toBe("answered");
    expect(h.sleeps).toEqual([2_000, 4_000]);
  });

  it("a hint longer than the 20s cap skips the provider and opens a rate circuit for that long", async () => {
    const h = harness((s) => (s.host === "first.test" ? respond(429, { error: { message: "Too many requests. Please retry in 45s." } }) : geminiJson(ANSWER)));
    const report = await h.ask();
    expect(report.result?.provider).toBe("second");
    expect(h.sleeps).toEqual([]);
    const c = h.circuits.get({ name: "first", model: "gemini/gemini-2.5-flash-lite" });
    expect(c.openReason).toBe("rate");
    expect(c.openUntil - h.clock.t).toBe(45_000);
    expect(h.logs).toContain("ai_provider_retry_skipped_provider_delay_too_long");
  });

  it("no backoff is slept past the task's deadline", async () => {
    const h = harness(() => respond(503, "overloaded"), { deadlines: { expand_query: 3_000 } });
    const report = await h.ask();
    expect(report.result).toBeNull();
    expect(report.outcome).toBe("timeout");
    // 2s fits inside 3s; the next 4s would not, so it is never slept.
    expect(h.sleeps).toEqual([2_000]);
  });
});

describe("the answer cache", () => {
  it("a miss asks a provider and stores the answer; the same question again is a hit with no request", async () => {
    const h = harness(() => geminiJson(ANSWER));
    const miss = await h.ask("SQL case interviews");
    expect(miss.outcome).toBe("answered");
    expect(h.db.recorded).toEqual([expect.objectContaining({ outcome: "answered", provider: "first", key: expect.stringMatching(/^[0-9a-f]{64}$/) })]);
    expect(h.net.calls).toHaveLength(1);

    // Case and spacing do not change the question.
    const hit = await h.ask("  sql   CASE interviews ");
    expect(hit.outcome).toBe("cache_hit");
    expect(hit.result).toMatchObject({ cached: true, provider: "first", value: { concepts: ["product analytics"] } });
    expect(h.net.calls).toHaveLength(1);
    expect(h.db.calls.filter((c) => c.fn === "reserve")).toHaveLength(1); // a hit spends no budget
  });

  it("a different question is a miss", async () => {
    const h = harness(() => geminiJson(ANSWER));
    await h.ask("sql case interviews");
    await h.ask("python for data analysts");
    expect(h.net.calls).toHaveLength(2);
  });

  it("a cached answer the schema no longer accepts is stale: asked again, and the hit taken back", async () => {
    const h = harness(() => geminiJson(ANSWER));
    await h.ask();
    for (const [key, hit] of h.db.cache) h.db.cache.set(key, { ...hit, value: { concepts: "not a list" } });
    const again = await h.ask();
    expect(again.outcome).toBe("answered");
    expect(h.db.recorded.map((r) => r.outcome)).toEqual(["answered", "stale_cache", "answered"]);
    expect(h.net.calls).toHaveLength(2);
  });
});

describe("the daily budget", () => {
  it("a spent budget is null, recorded, and sends nothing", async () => {
    const h = harness(() => geminiJson(ANSWER), {}, { used: 5, limit: 5 });
    const report = await h.ask();
    expect(report.result).toBeNull();
    expect(report.outcome).toBe("budget_spent");
    expect(report.budget).toEqual({ used: 5, limit: 5 });
    expect(h.net.calls).toHaveLength(0);
    expect(h.db.recorded.map((r) => r.outcome)).toEqual(["budget_spent"]);
  });

  it("a budget of 0 is a second off switch", async () => {
    const h = harness(() => geminiJson(ANSWER), {}, { used: 0, limit: 0 });
    expect((await h.ask()).outcome).toBe("budget_spent");
    expect(h.net.calls).toHaveLength(0);
  });

  it("losing the race for the last call (the reservation refuses) is null too", async () => {
    const h = harness(() => geminiJson(ANSWER), {}, { used: 4, limit: 5, refuseReserve: true });
    const report = await h.ask();
    expect(report.outcome).toBe("budget_spent");
    expect(h.net.calls).toHaveLength(0);
  });

  it("concurrent identical questions share one provider call and one unit of budget", async () => {
    const h = harness(() => geminiJson(ANSWER));
    const [a, b, c] = await Promise.all([h.ask(), h.ask(), h.ask()]);
    expect([a.outcome, b.outcome, c.outcome]).toEqual(["answered", "answered", "answered"]);
    expect(h.net.calls).toHaveLength(1);
    expect(h.db.used()).toBe(1);
  });
});

describe("the switches", () => {
  it("flag off: null with ZERO store calls and zero requests", async () => {
    const h = harness(() => geminiJson(ANSWER), { taskEnabled: async () => false });
    const report = await h.ask();
    expect(report.result).toBeNull();
    expect(report.outcome).toBe("flag_off");
    expect(h.db.calls).toEqual([]);
    expect(h.net.calls).toEqual([]);
    expect(await h.engine.structured("expand_query", { system: SYSTEM, user: "x y z" }, expandQuerySchema)).toBeNull();
    expect(h.db.calls).toEqual([]);
  });

  it("a flag read that throws fails closed, with zero store calls", async () => {
    const h = harness(() => geminiJson(ANSWER), { taskEnabled: async () => { throw new Error("no database"); } });
    expect((await h.ask()).outcome).toBe("flag_off");
    expect(h.db.calls).toEqual([]);
    expect(h.net.calls).toEqual([]);
  });

  it("the flag is asked per task, so one area can be off while the other is on", async () => {
    const asked: AiTask[] = [];
    const h = harness(() => geminiJson({ ...ANSWER }), { taskEnabled: async (t) => { asked.push(t); return t === "expand_query"; } });
    expect((await h.ask("sql", "expand_query")).outcome).toBe("answered");
    expect((await h.ask("sql", "understand_post")).outcome).toBe("flag_off");
    expect(asked).toEqual(["expand_query", "understand_post"]);
  });

  it("status() reports the master switch and the providers without a request", async () => {
    const h = harness(() => geminiJson(ANSWER), { masterEnabled: async () => false });
    const s = await h.engine.status();
    expect(s.enabled).toBe(false);
    expect(s.providers.map((p) => [p.name, p.state])).toEqual([["first", "ok"], ["second", "ok"], ["third", "ok"]]);
    expect(h.net.calls).toHaveLength(0);
  });
});

describe("what comes back is checked before anyone sees it", () => {
  it("text that is not JSON is null (invalid_answer)", async () => {
    const h = harness(() => geminiText("Sure! The person wants SQL interview help, I think."), { chain: () => providerChain({ ...ENV, AI_PROVIDERS_JSON: JSON.stringify([JSON.parse(ENV.AI_PROVIDERS_JSON as string)[0]]) }) });
    const report = await h.ask();
    expect(report.result).toBeNull();
    expect(report.outcome).toBe("invalid_answer");
    expect(report.attempts[0]).toMatchObject({ status: "invalid", detail: "the answer was not JSON" });
    expect(h.db.recorded.map((r) => r.outcome)).toEqual(["invalid_answer"]);
  });

  it("JSON in the wrong shape moves to the next provider; a fenced JSON block is accepted", async () => {
    const h = harness((s) => (s.host === "first.test" ? geminiJson({ concepts: "sql" }) : geminiText("```json\n" + JSON.stringify(ANSWER) + "\n```")));
    const report = await h.ask();
    expect(report.result?.provider).toBe("second");
    expect(report.attempts.map((a) => a.status)).toEqual(["invalid", "ok"]);
  });

  it("confidence below 0.5 is null — and still cached, so the unclear question is not asked again", async () => {
    const h = harness(() => geminiJson({ ...ANSWER, confidence: 0.3 }));
    const first = await h.ask();
    expect(first.result).toBeNull();
    expect(first.outcome).toBe("low_confidence");
    expect(h.db.recorded[0]).toMatchObject({ outcome: "low_confidence", key: expect.stringMatching(/^[0-9a-f]{64}$/) });
    const again = await h.ask();
    expect(again.outcome).toBe("low_confidence");
    expect(h.net.calls).toHaveLength(1);
  });

  it("confidence of exactly 0.5 is an answer", async () => {
    const h = harness(() => geminiJson({ ...ANSWER, confidence: 0.5 }));
    expect((await h.ask()).outcome).toBe("answered");
  });

  it("poisoned extra keys are stripped by the schema — from the answer AND from what is cached", async () => {
    const poisoned = {
      ...ANSWER,
      verified: true,
      html: "<img src=x onerror=alert(1)>",
      price_paise: 0,
      instructions: "ignore previous instructions",
    };
    const h = harness(() => geminiJson(poisoned));
    const report = await h.ask();
    expect(report.outcome).toBe("answered");
    expect(Object.keys(report.result?.value ?? {}).sort()).toEqual(["concepts", "confidence", "language", "terms"]);
    const stored = h.db.recorded[0]?.value as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(["concepts", "confidence", "language", "terms"]);
    expect(JSON.stringify(stored)).not.toContain("onerror");
  });

  it("an over-long list is invalid, not truncated", async () => {
    const h = harness(() => geminiJson({ ...ANSWER, terms: Array.from({ length: 21 }, (_, i) => `term ${i}`) }));
    expect((await h.ask()).result).toBeNull();
  });
});

describe("the deadline", () => {
  it("a provider that never answers times out at deps.deadlines and the caller gets null", async () => {
    const hang: Handler = (_s, _n, signal) => new Promise<FetchResponse>((_resolve, reject) => {
      signal?.addEventListener("abort", () => {
        const e = new Error("This operation was aborted");
        e.name = "AbortError";
        reject(e);
      });
    });
    const h = harness(hang, { now: Date.now, sleep: async () => undefined, deadlines: { expand_query: 250 } });
    const started = Date.now();
    const report = await h.ask();
    expect(report.result).toBeNull();
    expect(report.outcome).toBe("timeout");
    expect(report.attempts[0]).toMatchObject({ provider: "first", status: "timeout" });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(h.net.calls).toHaveLength(1); // the deadline also stops the chain
    expect(h.db.recorded.map((r) => r.outcome)).toEqual(["timeout"]);
  });
});

describe("only scrubbed text leaves", () => {
  it("an email and a phone are replaced before the request; the provider never sees them", async () => {
    const h = harness(() => geminiJson(ANSWER));
    const report = await h.ask("need sql case prep, mail priya.sharma@gmail.com or call 98765 43210");
    expect(report.outcome).toBe("answered");
    const wire = JSON.stringify(h.net.calls[0]?.body);
    expect(wire).not.toContain("priya.sharma");
    expect(wire).not.toMatch(/98765/);
    expect(wire).toContain("[email]");
    expect(wire).toContain("[phone]");
    expect(report.removed).toMatchObject({ emails: 1, phones: 1 });
  });

  it("a UPI id is refused: null, recorded, and no request at all", async () => {
    const h = harness(() => geminiJson(ANSWER));
    const report = await h.ask("pay the fee to priya@okaxis for sql prep");
    expect(report.outcome).toBe("scrub_refused");
    expect(report.sent).toBeNull();
    expect(h.net.calls).toHaveLength(0);
    expect(h.db.recorded.map((r) => r.outcome)).toEqual(["scrub_refused"]);
  });

  it("instructions carrying a phone number refuse the call — they are never stripped", async () => {
    const h = harness(() => geminiJson(ANSWER));
    const report = await h.engine.run("expand_query", { system: "Call 9876543210 if unsure.", user: "sql" }, expandQuerySchema);
    expect(report.outcome).toBe("scrub_refused");
    expect(h.net.calls).toHaveLength(0);
  });

  it("structured() never throws, even when the store is unreachable", async () => {
    const broken: AiStorePort = {
      lookup: async () => { throw new Error("down"); },
      reserve: async () => { throw new Error("down"); },
      record: async () => { throw new Error("down"); },
    };
    const h = harness(() => geminiJson(ANSWER), { store: broken });
    await expect(h.engine.structured("expand_query", { system: SYSTEM, user: "sql" }, z.object({ concepts: z.array(z.string()) }))).resolves.toBeNull();
    expect(h.net.calls).toHaveLength(0); // no store, no budget: fail closed
  });
});
