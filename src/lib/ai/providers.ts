/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PROVIDER CHAIN — FREE TIERS ONLY, PLAIN `fetch`, NO SDK
 * ═══════════════════════════════════════════════════════════════════════
 *  Mirrors pr_sentinel's `config.py` (`LLMProviderConfig`,
 *  `LLM_PROVIDERS_JSON`) and `engines/llm_client.py`, as far as connecting
 *  to free AI goes. Nothing else of it is ported.
 *
 *  `AI_PROVIDERS_JSON` has pr_sentinel's shape — an ordered JSON array of
 *
 *      { "name", "model", "api_key_env", "api_key", "base_url",
 *        "enabled", "local", "weight" }
 *
 *  (a bare string is a model). The model carries a litellm-style prefix
 *  that picks the wire protocol: `gemini/…`, `groq/…`, `openrouter/…`,
 *  `ollama/…`; anything else needs a `base_url` and is spoken to as
 *  OpenAI-compatible. `weight` is accepted for shape compatibility and
 *  unused — it only ever fed consensus, which this port deliberately omits.
 *
 *  Unset or empty → the free default chain below. Every provider in it is
 *  "configured" by an environment variable, so a deploy with no keys has
 *  no usable provider and every caller takes its deterministic path.
 *
 *  ⚠️  A `local` PROVIDER IS DEV-ONLY. Ollama runs on the developer's
 *      machine; in production it is reported `disabled` and never called.
 */

export type ProviderKind = "gemini" | "openai" | "ollama";

export type ProviderConfig = {
  name: string;
  /** As written, e.g. `gemini/gemini-2.5-flash-lite`. The cache key uses this. */
  model: string;
  apiKeyEnv: string | null;
  /** Inline key. Discouraged — prefer `api_key_env` — but pr_sentinel accepts it. */
  apiKey: string | null;
  baseUrl: string | null;
  enabled: boolean;
  local: boolean;
  weight: number;
};

export type ResolvedProvider = ProviderConfig & {
  /** null = a protocol we cannot speak; the provider is reported `disabled`. */
  kind: ProviderKind | null;
  /** The model id on the wire, prefix removed. */
  wireModel: string;
  endpoint: string;
};

export type ProviderChain = { providers: ResolvedProvider[]; configError: string | null; source: "AI_PROVIDERS_JSON" | "default" };

export type Env = Readonly<Record<string, string | undefined>>;

const GEMINI_BASE = "https://generativelanguage.googleapis.com";
const GROQ_BASE = "https://api.groq.com/openai/v1";
const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

/**
 * The free default chain. Gemini first — two models, because the free tier's
 * daily quota is per MODEL (`…PerDayPerProjectPerModel`), so the second is
 * more free capacity rather than a fallback in quality — then Groq's free
 * tier, then an OpenRouter `:free` model, then Ollama on the developer's own
 * machine when `OLLAMA_BASE_URL` says where it is.
 */
export function defaultProviders(env: Env): ProviderConfig[] {
  const chain: ProviderConfig[] = [
    { name: "gemini_flash_lite", model: "gemini/gemini-2.5-flash-lite", apiKeyEnv: "GEMINI_API_KEY", apiKey: null, baseUrl: null, enabled: true, local: false, weight: 1 },
    { name: "gemini_flash", model: "gemini/gemini-2.5-flash", apiKeyEnv: "GEMINI_API_KEY", apiKey: null, baseUrl: null, enabled: true, local: false, weight: 1 },
    { name: "groq", model: "groq/llama-3.3-70b-versatile", apiKeyEnv: "GROQ_API_KEY", apiKey: null, baseUrl: null, enabled: true, local: false, weight: 1 },
    { name: "openrouter_free", model: "openrouter/meta-llama/llama-3.3-70b-instruct:free", apiKeyEnv: "OPENROUTER_API_KEY", apiKey: null, baseUrl: null, enabled: true, local: false, weight: 1 },
  ];
  const ollama = (env.OLLAMA_BASE_URL ?? "").trim();
  if (ollama) {
    chain.push({ name: "ollama_local", model: "ollama/llama3.1:8b-instruct", apiKeyEnv: null, apiKey: null, baseUrl: ollama, enabled: true, local: true, weight: 0.8 });
  }
  return chain;
}

function asBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return !["false", "0", "no", "off", ""].includes(v.trim().toLowerCase());
  if (typeof v === "number") return v !== 0;
  return fallback;
}

/**
 * `llm_provider_configs()`, minus the raise: a broken `AI_PROVIDERS_JSON`
 * yields NO providers and an error the admin page shows. `structured()` must
 * never throw, and guessing a chain from a half-parsed value would send text
 * somewhere nobody chose.
 */
export function parseProviderConfigs(env: Env): { configs: ProviderConfig[]; error: string | null; source: ProviderChain["source"] } {
  const raw = (env.AI_PROVIDERS_JSON ?? "").trim();
  if (!raw) return { configs: defaultProviders(env), error: null, source: "default" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { configs: [], error: "AI_PROVIDERS_JSON is not valid JSON. Use a JSON array of provider objects.", source: "AI_PROVIDERS_JSON" };
  }
  if (!Array.isArray(parsed)) {
    return { configs: [], error: "AI_PROVIDERS_JSON must decode to a list.", source: "AI_PROVIDERS_JSON" };
  }
  if (parsed.length === 0) return { configs: defaultProviders(env), error: null, source: "default" };

  const configs: ProviderConfig[] = [];
  for (let i = 0; i < parsed.length; i++) {
    let item: unknown = parsed[i];
    const idx = i + 1;
    if (typeof item === "string") item = { name: `provider_${idx}`, model: item };
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { configs: [], error: `Provider entry #${idx} must be an object or model string.`, source: "AI_PROVIDERS_JSON" };
    }
    const o = item as Record<string, unknown>;
    const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
    const weight = Number(o.weight ?? 1);
    configs.push({
      name: str(o.name) ?? `provider_${idx}`,
      model: str(o.model) ?? "",
      apiKeyEnv: str(o.api_key_env),
      apiKey: str(o.api_key),
      baseUrl: str(o.base_url),
      enabled: asBool(o.enabled, true),
      local: asBool(o.local, false),
      weight: Number.isFinite(weight) ? weight : 1,
    });
  }
  // pr_sentinel drops entries with no model; disabled ones are KEPT here so
  // the admin page can say they are switched off rather than lose them.
  return { configs: configs.filter((c) => c.model), error: null, source: "AI_PROVIDERS_JSON" };
}

/** Which protocol, which model on the wire, and where. */
export function resolveProvider(c: ProviderConfig): ResolvedProvider {
  const lower = c.model.toLowerCase();
  const base = (c.baseUrl ?? "").replace(/\/+$/, "");
  const strip = (prefix: string) => c.model.slice(prefix.length);
  const host = (() => {
    try { return base ? new URL(base).hostname.toLowerCase() : ""; } catch { return ""; }
  })();

  if (c.local || lower.startsWith("ollama/") || lower.startsWith("local/")) {
    const wire = lower.startsWith("ollama/") ? strip("ollama/") : lower.startsWith("local/") ? strip("local/") : c.model;
    return { ...c, kind: "ollama", wireModel: wire, endpoint: base || "http://localhost:11434" };
  }
  if (lower.startsWith("gemini/") || lower.startsWith("gemini-") || host === "generativelanguage.googleapis.com") {
    const wire = lower.startsWith("gemini/") ? strip("gemini/") : c.model;
    return { ...c, kind: "gemini", wireModel: wire, endpoint: base || GEMINI_BASE };
  }
  if (lower.startsWith("groq/") || host === "api.groq.com") {
    return { ...c, kind: "openai", wireModel: lower.startsWith("groq/") ? strip("groq/") : c.model, endpoint: base || GROQ_BASE };
  }
  if (lower.startsWith("openrouter/") || host === "openrouter.ai") {
    return { ...c, kind: "openai", wireModel: lower.startsWith("openrouter/") ? strip("openrouter/") : c.model, endpoint: base || OPENROUTER_BASE };
  }
  if (base) return { ...c, kind: "openai", wireModel: lower.startsWith("openai/") ? strip("openai/") : c.model, endpoint: base };
  return { ...c, kind: null, wireModel: c.model, endpoint: "" };
}

export function providerChain(env: Env): ProviderChain {
  const { configs, error, source } = parseProviderConfigs(env);
  return { providers: configs.map(resolveProvider), configError: error, source };
}

/** `resolved_api_key()`: an inline key first, then the named variable. */
export function resolvedApiKey(p: ProviderConfig, env: Env): string | null {
  if (p.apiKey) return p.apiKey;
  if (p.apiKeyEnv) {
    const value = (env[p.apiKeyEnv] ?? "").trim();
    if (value) return value;
  }
  return null;
}

export type Availability = "usable" | "unconfigured" | "disabled";

/** `is_usable()`, plus the two refusals pr_sentinel did not need: an unknown protocol, and local in production. */
export function availability(p: ResolvedProvider, env: Env, isProduction: boolean): { state: Availability; detail: string } {
  if (!p.enabled) return { state: "disabled", detail: "switched off in AI_PROVIDERS_JSON" };
  if (p.kind === null) return { state: "disabled", detail: "unknown provider: give the model a gemini/, groq/, openrouter/ or ollama/ prefix, or a base_url" };
  if (p.local) {
    return isProduction
      ? { state: "disabled", detail: "local providers run on a developer's machine and are never called in production" }
      : { state: "usable", detail: `local at ${p.endpoint}` };
  }
  if (resolvedApiKey(p, env)) return { state: "usable", detail: p.apiKeyEnv ? `${p.apiKeyEnv} is set` : "inline key" };
  return { state: "unconfigured", detail: p.apiKeyEnv ? `${p.apiKeyEnv} is not set` : "no api_key_env" };
}

/* ═══════════════════════════════════════════════════════════════════════
 *  ERRORS — pr_sentinel's classifiers, ported line for line.
 *
 *  They read the error TEXT, as pr_sentinel reads `str(exc)` from litellm,
 *  which carries the provider's body. Our message is
 *  `HTTP <status> <statusText>: <body>` for the same reason.
 * ═══════════════════════════════════════════════════════════════════════ */

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** From a `Retry-After` header — pr_sentinel's `retry_after` attribute. */
    readonly retryAfterSeconds: number | null = null,
    /** `empty`: the provider answered with no usable text — retrying will not change that. */
    readonly failure: "http" | "network" | "timeout" | "empty" = "http",
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

/** `_is_auth_error` */
export function isAuthError(message: string): boolean {
  const msg = message.toLowerCase();
  return (
    msg.includes("api key not valid") ||
    msg.includes("api_key_invalid") ||
    msg.includes("invalid api key") ||
    msg.includes("authenticationerror") ||
    msg.includes("unauthorized") ||
    msg.includes("invalid x-api-key")
  );
}

/** `_is_hard_quota_exhausted` — Gemini's free-tier quota errors, exactly as pr_sentinel recognises them. */
export function isHardQuotaExhausted(message: string): boolean {
  const msg = message.toLowerCase();
  // Python's `msg.replace(" ", "")` removes spaces only, not all whitespace.
  const compact = msg.split(" ").join("");
  return (
    msg.includes("insufficient_quota") ||
    msg.includes("quota exceeded") ||
    (msg.includes("resource_exhausted") && msg.includes("quota")) ||
    msg.includes("generativelanguage.googleapis.com/generate_content_free_tier_requests") ||
    (msg.includes("free_tier") && msg.includes("exceeded")) ||
    compact.includes("perdayperprojectpermodel") ||
    (msg.includes("current quota") && msg.includes("exceeded"))
  );
}

const RETRY_PATTERNS: readonly RegExp[] = [
  /retryDelay["']?\s*:\s*["']?(\d+(?:\.\d+)?)\s*(ms|s)["']?/i,
  /Please retry in (\d+(?:\.\d+)?)\s*(ms|s)/i,
  /retry in (\d+(?:\.\d+)?)\s*(ms|s)/i,
];

/** `_extract_retry_delay_seconds`: an attribute first, then the three message patterns, in order. */
export function extractRetryDelaySeconds(err: { message: string; retryAfterSeconds?: number | null }): number | null {
  const attr = err.retryAfterSeconds;
  if (typeof attr === "number" && Number.isFinite(attr)) return attr;
  for (const pattern of RETRY_PATTERNS) {
    const match = pattern.exec(err.message);
    if (!match) continue;
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return null;
    return (match[2] ?? "s").toLowerCase() === "ms" ? value / 1000 : value;
  }
  return null;
}

/** `Retry-After` is seconds or an HTTP date; `retry-after-ms` is what some OpenAI-compatible hosts send. */
export function retryAfterFromHeaders(headers: { get(name: string): string | null }, now: number): number | null {
  const ms = Number(headers.get("retry-after-ms"));
  if (Number.isFinite(ms) && ms > 0) return ms / 1000;
  const raw = (headers.get("retry-after") ?? "").trim();
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, (at - now) / 1000) : null;
}

/* ═══════════════════════════════════════════════════════════════════════
 *  THE WIRE. Each returns the model's raw text; the engine parses and
 *  validates it. Temperature is pr_sentinel's 0.1.
 * ═══════════════════════════════════════════════════════════════════════ */

export type FetchResponse = {
  ok: boolean;
  status: number;
  statusText: string;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
};
export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<FetchResponse>;

export type CompletionRequest = { system: string; user: string; temperature?: number; maxOutputTokens?: number };

async function post(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
  now: () => number,
): Promise<unknown> {
  let res: FetchResponse;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal });
  } catch (e) {
    const aborted = signal.aborted || (e instanceof Error && e.name === "AbortError");
    throw new ProviderError(aborted ? "timed out waiting for the provider" : `network error: ${e instanceof Error ? e.message : String(e)}`, null, null, aborted ? "timeout" : "network");
  }
  const text = await res.text().catch(() => "");
  if (!res.ok) {
    throw new ProviderError(`HTTP ${res.status} ${res.statusText}: ${text.slice(0, 2000)}`, res.status, retryAfterFromHeaders(res.headers, now()));
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProviderError(`HTTP ${res.status}: the provider's envelope was not JSON`, res.status, null, "empty");
  }
}

const field = (o: unknown, key: string): unknown =>
  o && typeof o === "object" ? (o as Record<string, unknown>)[key] : undefined;

/** Text the model produced, or a ProviderError saying why there was none. */
export async function complete(
  p: ResolvedProvider,
  apiKey: string | null,
  req: CompletionRequest,
  fetchImpl: FetchLike,
  signal: AbortSignal,
  now: () => number = Date.now,
): Promise<string> {
  const temperature = req.temperature ?? 0.1;
  const maxTokens = req.maxOutputTokens ?? 2048;

  if (p.kind === "gemini") {
    const url = `${p.endpoint}/v1beta/models/${encodeURIComponent(p.wireModel)}:generateContent`;
    const generationConfig: Record<string, unknown> = { temperature, maxOutputTokens: maxTokens, responseMimeType: "application/json" };
    // 2.5 Flash thinks by default, and thinking spends output tokens before
    // a word of the answer — a JSON object can arrive truncated. None of the
    // three tasks needs it.
    if (/^gemini-2\.5-flash/i.test(p.wireModel)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: "user", parts: [{ text: req.user }] }],
      generationConfig,
    };
    const json = await post(fetchImpl, url, { "x-goog-api-key": apiKey ?? "" }, body, signal, now);
    const candidates = field(json, "candidates");
    const first = Array.isArray(candidates) ? candidates[0] : undefined;
    const parts = field(field(first, "content"), "parts");
    const text = Array.isArray(parts) ? parts.map((part) => String(field(part, "text") ?? "")).join("") : "";
    if (!text.trim()) {
      const blocked = field(field(json, "promptFeedback"), "blockReason");
      const finish = field(first, "finishReason");
      throw new ProviderError(`no answer (${String(blocked ?? finish ?? "empty response")})`, 200, null, "empty");
    }
    return text;
  }

  if (p.kind === "openai") {
    const body = {
      model: p.wireModel,
      messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
      temperature,
      max_tokens: maxTokens,
      response_format: { type: "json_object" },
    };
    const json = await post(fetchImpl, `${p.endpoint}/chat/completions`, { authorization: `Bearer ${apiKey ?? ""}` }, body, signal, now);
    const choices = field(json, "choices");
    const content = field(field(Array.isArray(choices) ? choices[0] : undefined, "message"), "content");
    if (typeof content !== "string" || !content.trim()) {
      const err = field(json, "error");
      throw new ProviderError(`no answer (${err ? JSON.stringify(err).slice(0, 300) : "empty choices"})`, 200, null, "empty");
    }
    return content;
  }

  if (p.kind === "ollama") {
    const body = {
      model: p.wireModel,
      messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
      stream: false,
      format: "json",
      options: { temperature },
    };
    const json = await post(fetchImpl, `${p.endpoint}/api/chat`, {}, body, signal, now);
    const content = field(field(json, "message"), "content");
    if (typeof content !== "string" || !content.trim()) throw new ProviderError("no answer (empty message)", 200, null, "empty");
    return content;
  }

  throw new ProviderError("unknown provider protocol", null);
}

/**
 * JSON out of a model's text. `responseMimeType`/`json_object` make this
 * the whole string almost always; a fenced block or a sentence around the
 * object is tolerated, anything else is not an answer.
 */
export function parseJsonAnswer(text: string): unknown {
  const t = text.trim();
  try { return JSON.parse(t) as unknown; } catch { /* fall through */ }
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fenced?.[1]) {
    try { return JSON.parse(fenced[1].trim()) as unknown; } catch { /* fall through */ }
  }
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)) as unknown; } catch { /* fall through */ }
  }
  return undefined;
}
