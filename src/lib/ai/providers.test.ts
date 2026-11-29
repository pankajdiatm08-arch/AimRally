import { describe, expect, it } from "vitest";
import {
  availability, complete, defaultProviders, extractRetryDelaySeconds, isAuthError, isHardQuotaExhausted,
  parseJsonAnswer, parseProviderConfigs, ProviderError, providerChain, resolveProvider, retryAfterFromHeaders,
  type FetchLike, type FetchResponse,
} from "./providers";

/**
 * The classifiers read the error TEXT, as pr_sentinel reads litellm's
 * `str(exc)`: `HTTP <status> <statusText>: <body>`. These are Gemini's real
 * free-tier bodies, carried through that exact message shape.
 */

const GEMINI_PER_DAY_BODY = JSON.stringify({
  error: {
    code: 429,
    message: "You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-2.5-flash-lite\nPlease retry in 41.373217s.",
    status: "RESOURCE_EXHAUSTED",
    details: [
      { "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier", quotaDimensions: { location: "global", model: "gemini-2.5-flash-lite" }, quotaValue: "20" }] },
      { "@type": "type.googleapis.com/google.rpc.Help", links: [{ description: "Learn more about Gemini API quotas", url: "https://ai.google.dev/gemini-api/docs/rate-limits" }] },
      { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "41s" },
    ],
  },
});
const GEMINI_PER_MINUTE_BODY = JSON.stringify({
  error: { code: 429, message: "Resource has been exhausted (e.g. check quota).", status: "RESOURCE_EXHAUSTED" },
});
const asMessage = (status: number, statusText: string, body: string) => `HTTP ${status} ${statusText}: ${body}`;

describe("isHardQuotaExhausted — Gemini's 429 bodies", () => {
  it("the per-day free-tier body is a hard quota", () => {
    expect(isHardQuotaExhausted(asMessage(429, "Too Many Requests", GEMINI_PER_DAY_BODY))).toBe(true);
  });

  it("RESOURCE_EXHAUSTED naming a quota is a hard quota", () => {
    expect(isHardQuotaExhausted(asMessage(429, "Too Many Requests", GEMINI_PER_MINUTE_BODY))).toBe(true);
  });

  it("the quota id alone is enough, spaces or not", () => {
    expect(isHardQuotaExhausted("violated GenerateRequestsPerDayPerProjectPerModel-FreeTier")).toBe(true);
    expect(isHardQuotaExhausted("Generate Requests Per Day Per Project Per Model")).toBe(true);
  });

  it("OpenAI-compatible insufficient_quota is a hard quota", () => {
    expect(isHardQuotaExhausted('HTTP 429 : {"error":{"code":"insufficient_quota"}}')).toBe(true);
  });

  it("a plain rate limit, a 500 and a timeout are not", () => {
    expect(isHardQuotaExhausted("HTTP 429 Too Many Requests: Rate limit reached for model llama-3.3-70b-versatile in organization on tokens per minute (TPM). Please try again in 2.5s.")).toBe(false);
    expect(isHardQuotaExhausted("HTTP 500 Internal Server Error: internal")).toBe(false);
    expect(isHardQuotaExhausted("timed out waiting for the provider")).toBe(false);
  });
});

describe("extractRetryDelaySeconds — the retry hint", () => {
  it("reads RetryInfo.retryDelay from the body first", () => {
    expect(extractRetryDelaySeconds({ message: asMessage(429, "Too Many Requests", GEMINI_PER_DAY_BODY) })).toBe(41);
  });

  it("reads 'Please retry in …' when there is no retryDelay", () => {
    expect(extractRetryDelaySeconds({ message: "Quota exceeded. Please retry in 41.373217s." })).toBeCloseTo(41.373217);
    expect(extractRetryDelaySeconds({ message: "slow down, retry in 500ms" })).toBe(0.5);
  });

  it("a Retry-After attribute beats the message", () => {
    expect(extractRetryDelaySeconds({ message: "Please retry in 41s", retryAfterSeconds: 7 })).toBe(7);
  });

  it("no hint is null", () => {
    expect(extractRetryDelaySeconds({ message: asMessage(429, "Too Many Requests", GEMINI_PER_MINUTE_BODY) })).toBeNull();
    expect(extractRetryDelaySeconds({ message: "HTTP 503 Service Unavailable: overloaded" })).toBeNull();
  });
});

describe("retryAfterFromHeaders", () => {
  const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });
  it("seconds, milliseconds, an HTTP date, or nothing", () => {
    const now = Date.parse("2026-10-06T10:00:00Z");
    expect(retryAfterFromHeaders(headers({ "retry-after": "5" }), now)).toBe(5);
    expect(retryAfterFromHeaders(headers({ "retry-after-ms": "1500" }), now)).toBe(1.5);
    expect(retryAfterFromHeaders(headers({ "retry-after": "Tue, 06 Oct 2026 10:00:30 GMT" }), now)).toBe(30);
    expect(retryAfterFromHeaders(headers({}), now)).toBeNull();
  });
});

describe("isAuthError", () => {
  it("recognises a refused key and nothing else", () => {
    expect(isAuthError('HTTP 400 Bad Request: {"error":{"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}')).toBe(true);
    expect(isAuthError("HTTP 401 Unauthorized: Invalid API Key")).toBe(true);
    expect(isAuthError(asMessage(429, "Too Many Requests", GEMINI_PER_DAY_BODY))).toBe(false);
  });
});

describe("AI_PROVIDERS_JSON", () => {
  it("unset is the free default chain, Gemini first; OLLAMA_BASE_URL adds a local provider", () => {
    const chain = parseProviderConfigs({});
    expect(chain.source).toBe("default");
    expect(chain.error).toBeNull();
    expect(chain.configs.map((c) => c.name)).toEqual(["gemini_flash_lite", "gemini_flash", "groq", "openrouter_free"]);
    expect(chain.configs.map((c) => c.apiKeyEnv)).toEqual(["GEMINI_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"]);
    expect(defaultProviders({ OLLAMA_BASE_URL: "http://localhost:11434" }).at(-1)).toMatchObject({ name: "ollama_local", local: true });
  });

  it("an empty array is the default chain too", () => {
    expect(parseProviderConfigs({ AI_PROVIDERS_JSON: "[]" }).source).toBe("default");
  });

  it("pr_sentinel's shape: objects and bare model strings, in order", () => {
    const { configs, error, source } = parseProviderConfigs({
      AI_PROVIDERS_JSON: JSON.stringify([
        { name: "stub", model: "gemini/gemini-2.5-flash-lite", api_key_env: "STUB_KEY", base_url: "http://127.0.0.1:4499", weight: 2 },
        "groq/llama-3.3-70b-versatile",
        { name: "off", model: "openrouter/x:free", enabled: "false" },
        { name: "nomodel" },
        { name: "lan", model: "ollama/llama3.1", local: "true", base_url: "http://10.0.0.5:11434" },
      ]),
    });
    expect(error).toBeNull();
    expect(source).toBe("AI_PROVIDERS_JSON");
    expect(configs.map((c) => [c.name, c.model, c.enabled, c.local])).toEqual([
      ["stub", "gemini/gemini-2.5-flash-lite", true, false],
      ["provider_2", "groq/llama-3.3-70b-versatile", true, false],
      ["off", "openrouter/x:free", false, false],
      ["lan", "ollama/llama3.1", true, true],
    ]);
    expect(configs[0]).toMatchObject({ apiKeyEnv: "STUB_KEY", baseUrl: "http://127.0.0.1:4499", weight: 2 });
  });

  it("broken JSON or a non-list yields NO providers and an error — never a guessed chain", () => {
    expect(parseProviderConfigs({ AI_PROVIDERS_JSON: "[{oops" })).toMatchObject({ configs: [], error: expect.stringMatching(/not valid JSON/) });
    expect(parseProviderConfigs({ AI_PROVIDERS_JSON: '{"name":"x"}' })).toMatchObject({ configs: [], error: expect.stringMatching(/must decode to a list/) });
    expect(parseProviderConfigs({ AI_PROVIDERS_JSON: "[42]" })).toMatchObject({ configs: [], error: expect.stringMatching(/#1/) });
    expect(providerChain({ AI_PROVIDERS_JSON: "nope" }).providers).toEqual([]);
  });

  it("the model prefix picks the protocol; base_url points it at a stub", () => {
    const [stub, groq, router, unknown, compat] = providerChain({
      AI_PROVIDERS_JSON: JSON.stringify([
        { name: "stub", model: "gemini/gemini-2.5-flash-lite", base_url: "http://127.0.0.1:4499/" },
        { name: "groq", model: "groq/llama-3.3-70b-versatile" },
        { name: "router", model: "openrouter/meta-llama/llama-3.3-70b-instruct:free" },
        { name: "mystery", model: "mystery-model" },
        { name: "compat", model: "openai/some-model", base_url: "http://127.0.0.1:4498/v1" },
      ]),
    }).providers;
    expect(stub).toMatchObject({ kind: "gemini", wireModel: "gemini-2.5-flash-lite", endpoint: "http://127.0.0.1:4499" });
    expect(groq).toMatchObject({ kind: "openai", wireModel: "llama-3.3-70b-versatile", endpoint: "https://api.groq.com/openai/v1" });
    expect(router).toMatchObject({ kind: "openai", wireModel: "meta-llama/llama-3.3-70b-instruct:free", endpoint: "https://openrouter.ai/api/v1" });
    expect(unknown?.kind).toBeNull();
    expect(compat).toMatchObject({ kind: "openai", wireModel: "some-model", endpoint: "http://127.0.0.1:4498/v1" });
  });
});

describe("availability", () => {
  const p = (model: string, extra: Record<string, unknown> = {}) =>
    resolveProvider({ name: "p", model, apiKeyEnv: "K", apiKey: null, baseUrl: null, enabled: true, local: false, weight: 1, ...extra });
  it("usable with a key, unconfigured without, disabled when off or unknown", () => {
    expect(availability(p("gemini/x"), { K: "v" }, true).state).toBe("usable");
    expect(availability(p("gemini/x"), { K: "  " }, true)).toEqual({ state: "unconfigured", detail: "K is not set" });
    expect(availability(p("gemini/x", { enabled: false }), { K: "v" }, true).state).toBe("disabled");
    expect(availability(p("mystery"), { K: "v" }, true).state).toBe("disabled");
    expect(availability(p("gemini/x", { apiKeyEnv: null, apiKey: "inline" }), {}, true).state).toBe("usable");
  });
  it("a local provider is never used in production", () => {
    expect(availability(p("ollama/llama3.1", { local: true }), {}, true).state).toBe("disabled");
    expect(availability(p("ollama/llama3.1", { local: true }), {}, false).state).toBe("usable");
  });
});

describe("complete() on the wire, with a fake fetch", () => {
  const gemini = resolveProvider({ name: "stub", model: "gemini/gemini-2.5-flash", apiKeyEnv: null, apiKey: null, baseUrl: "http://stub.test", enabled: true, local: false, weight: 1 });
  const reply = (status: number, body: string, headers: Record<string, string> = {}): FetchResponse => ({
    ok: status < 300, status, statusText: status === 429 ? "Too Many Requests" : "OK",
    headers: { get: (n) => headers[n.toLowerCase()] ?? null }, text: async () => body,
  });

  it("sends Gemini's generateContent shape: key header, JSON mode, no thinking on 2.5 Flash", async () => {
    let seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | null = null;
    const fetch: FetchLike = async (url, init) => {
      seen = { url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> };
      return reply(200, JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] }));
    };
    const text = await complete(gemini, "k-123", { system: "sys", user: "hello" }, fetch, new AbortController().signal);
    expect(text).toBe('{"a":1}');
    expect(seen!.url).toBe("http://stub.test/v1beta/models/gemini-2.5-flash:generateContent");
    expect(seen!.headers["x-goog-api-key"]).toBe("k-123");
    expect(seen!.body).toMatchObject({
      systemInstruction: { parts: [{ text: "sys" }] },
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.1, thinkingConfig: { thinkingBudget: 0 } },
    });
  });

  it("a 429 carries status, body and Retry-After into the error the classifiers read", async () => {
    const fetch: FetchLike = async () => reply(429, GEMINI_PER_DAY_BODY, { "retry-after": "41" });
    const err = await complete(gemini, "k", { system: "s", user: "u" }, fetch, new AbortController().signal).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    const pe = err as ProviderError;
    expect(pe.status).toBe(429);
    expect(pe.retryAfterSeconds).toBe(41);
    expect(isHardQuotaExhausted(pe.message)).toBe(true);
    expect(extractRetryDelaySeconds(pe)).toBe(41);
  });

  it("an envelope that is not JSON, and a blocked prompt, are 'empty' — not worth a retry", async () => {
    const notJson: FetchLike = async () => reply(200, "<html>proxy error</html>");
    const e1 = await complete(gemini, "k", { system: "s", user: "u" }, notJson, new AbortController().signal).catch((e: unknown) => e as ProviderError);
    expect(e1).toMatchObject({ failure: "empty" });
    const blocked: FetchLike = async () => reply(200, JSON.stringify({ promptFeedback: { blockReason: "SAFETY" } }));
    const e2 = await complete(gemini, "k", { system: "s", user: "u" }, blocked, new AbortController().signal).catch((e: unknown) => e as ProviderError);
    expect(e2).toMatchObject({ failure: "empty", message: "no answer (SAFETY)" });
  });

  it("an aborted request is a timeout", async () => {
    const controller = new AbortController();
    const fetch: FetchLike = async () => { controller.abort(); const e = new Error("aborted"); e.name = "AbortError"; throw e; };
    const e = await complete(gemini, "k", { system: "s", user: "u" }, fetch, controller.signal).catch((x: unknown) => x as ProviderError);
    expect(e).toMatchObject({ failure: "timeout", status: null });
  });
});

describe("parseJsonAnswer", () => {
  it("plain, fenced, or inside a sentence; anything else is undefined", () => {
    expect(parseJsonAnswer('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonAnswer('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(parseJsonAnswer('Here you go: {"a":3} — hope it helps')).toEqual({ a: 3 });
    expect(parseJsonAnswer("I cannot help with that.")).toBeUndefined();
    expect(parseJsonAnswer('{"a":')).toBeUndefined();
  });
});
