/**
 * ═══════════════════════════════════════════════════════════════════════
 *  UI REVIEW LOOP — THE PURE PART (no network, no disk, no browser)
 * ═══════════════════════════════════════════════════════════════════════
 *  Everything here is deterministic so `core.test.ts` can pin it with
 *  recorded provider responses. The runner (`scripts/review-ui-with-ai.mjs`)
 *  owns I/O; this module owns the judgement about what a response MEANS.
 *
 *  Why normalise at all: three models describe one defect three ways
 *  ("Colour & contrast" / "color" / "Contrast"). Agreement is the signal
 *  worth ranking on, and it only exists if the same defect lands on the
 *  same key.
 */

export const SEVERITIES = ["blocker", "major", "minor", "polish"];
export const SEVERITY_WEIGHT = { blocker: 8, major: 4, minor: 2, polish: 1 };

export const CATEGORIES = {
  "typography": "Typography",
  "colour-contrast": "Colour & contrast",
  "spacing-layout": "Spacing & layout",
  "visual-hierarchy": "Visual hierarchy",
  "components-consistency": "Components & consistency",
  "copy-content": "Copy & content",
  "trust-money": "Trust & money clarity",
  "accessibility": "Accessibility",
  "mobile-ergonomics": "Mobile ergonomics",
  "states": "Empty, loading & error states",
  "workflow-friction": "Workflow & journey friction",
  "use-case-fit": "Use-case fit",
};

// Order matters: the first pattern that matches wins, so the narrow ones
// ("error state", "contrast") sit before the broad ones ("text", "access").
const CATEGORY_PATTERNS = [
  ["workflow-friction", /workflow|journey|friction|flow|dead.?end|navigation/],
  ["use-case-fit", /use.?case|fit|coverage|audience|persona/],
  ["states", /empty|loading|error|state|skeleton/],
  ["trust-money", /trust|money|pric|payment|fee|refund|receipt|checkout/],
  ["mobile-ergonomics", /mobile|thumb|tap|touch|ergonom|viewport|small screen/],
  ["colour-contrast", /colou?r|contrast|palette/],
  ["typography", /typo|font|typeface|type.?scale|text.?size|line.?height/],
  ["spacing-layout", /spac|layout|align|grid|whitespace|density|padding|margin/],
  ["visual-hierarchy", /hierarch|emphasis|focal|prominen|scannab/],
  ["components-consistency", /component|consisten|pattern|design.?system|icon|button style/],
  ["accessibility", /access|a11y|wcag|screen.?reader|aria|focus|keyboard|alt text/],
  ["copy-content", /copy|content|wording|text|microcopy|language|tone|label/],
];

const slug = (s) => String(s ?? "").toLowerCase().normalize("NFKD")
  .replace(/&/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** A free-text category from any model → one of CATEGORIES' keys, or "other". */
export function normaliseCategory(raw) {
  const s = slug(raw);
  if (!s) return "other";
  if (s in CATEGORIES) return s;
  for (const [key, label] of Object.entries(CATEGORIES)) if (slug(label) === s) return key;
  const text = s.replace(/-/g, " ");
  for (const [key, re] of CATEGORY_PATTERNS) if (re.test(text)) return key;
  return "other";
}

/** Models say "critical", "high", "nit"… → blocker | major | minor | polish. */
export function normaliseSeverity(raw) {
  const s = String(raw ?? "").toLowerCase().trim();
  if (SEVERITIES.includes(s)) return s;
  if (/block|critical|severe|p0|showstopper/.test(s)) return "blocker";
  if (/major|high|serious|important|p1/.test(s)) return "major";
  if (/polish|nit|cosmetic|low|trivial|p3/.test(s)) return "polish";
  return "minor";
}

const STOP = new Set(["the", "a", "an", "of", "on", "in", "at", "to", "for", "and", "with", "near", "is", "are", "its", "this", "that", "page", "screen", "section", "area"]);

/** "The 'Join pool' button, top of the card" ≈ "card top: join pool button". */
export function normaliseLocation(raw) {
  const tokens = String(raw ?? "").toLowerCase().normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter((t) => t && !STOP.has(t))
    .map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t));
  return [...new Set(tokens)].sort().slice(0, 6).join(" ");
}

/** FNV-1a, 32-bit: stable across runs and machines, which is all an id needs. */
export function shortHash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

export function findingKey(target, category, location) {
  return `${target}|${normaliseCategory(category)}|${normaliseLocation(location)}`;
}
export const findingId = (key) => `UIR-${shortHash(key)}`;

const clamp = (n, lo, hi, dflt) => {
  const x = Number(n);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : dflt;
};

/** Pull the first JSON object out of a model reply: fences, prose, think-tags and all. */
export function extractJson(text) {
  if (text && typeof text === "object") return text;
  let s = String(text ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (fence) s = fence[1].trim();
  try { return JSON.parse(s); } catch { /* fall through to brace scan */ }
  const start = s.indexOf("{");
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) {
      try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/** Anything shaped roughly like the rubric's schema → exactly the schema. */
export function coerceReview(obj) {
  const o = obj && typeof obj === "object" ? obj : {};
  const findings = (Array.isArray(o.findings) ? o.findings : [])
    .filter((f) => f && typeof f === "object" && (f.problem || f.suggestion))
    .map((f) => ({
      category: normaliseCategory(f.category),
      severity: normaliseSeverity(f.severity),
      location: String(f.location ?? "").slice(0, 200),
      problem: String(f.problem ?? "").slice(0, 600),
      suggestion: String(f.suggestion ?? "").slice(0, 600),
      rationale: String(f.rationale ?? "").slice(0, 600),
      confidence: clamp(f.confidence, 0, 1, 0.5),
    }));
  const strengths = (Array.isArray(o.strengths) ? o.strengths : [])
    .map((s) => (typeof s === "string" ? s : s?.text ?? s?.strength ?? JSON.stringify(s)))
    .filter(Boolean).map((s) => String(s).slice(0, 300));
  /** @type {Record<string, number>} */
  const scores = {};
  if (o.scores && typeof o.scores === "object") {
    for (const [k, v] of Object.entries(o.scores)) {
      const key = normaliseCategory(k);
      if (key !== "other" && Number.isFinite(Number(v))) scores[key] = clamp(v, 1, 10, 5);
    }
  }
  // The owner's two direct questions, asked of every reviewer (7 Oct 2026):
  // does this look generated by an AI tool or made by real designers and
  // developers, and what about the colours. Kept verbatim, not scored.
  const v = o.verdict && typeof o.verdict === "object" ? o.verdict : {};
  const looks = String(v.looksAiGenerated ?? "").toLowerCase();
  const verdict = {
    looksAiGenerated: ["yes", "partly", "no"].includes(looks) ? looks : "unanswered",
    craft: String(v.craft ?? "").slice(0, 1200),
    colour: String(v.colour ?? v.color ?? "").slice(0, 1200),
  };
  return { findings, strengths, scores, verdict };
}

/** Gemini `generateContent` → review. Text lives in candidates[0].content.parts[*].text. */
export function parseGeminiResponse(json) {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  const parsed = extractJson(text);
  if (!parsed) throw new Error(`gemini: no JSON in reply (finishReason=${json?.candidates?.[0]?.finishReason ?? "none"})`);
  return coerceReview(parsed);
}

/** OpenAI-compatible chat (Groq, OpenRouter, Pollinations) → review. */
export function parseOpenAICompatResponse(json) {
  const msg = json?.choices?.[0]?.message ?? {};
  const content = Array.isArray(msg.content)
    ? msg.content.map((p) => (typeof p === "string" ? p : p?.text ?? "")).join("")
    : msg.content ?? "";
  const parsed = extractJson(content);
  if (!parsed) throw new Error(`openai-compatible: no JSON in reply (finish_reason=${json?.choices?.[0]?.finish_reason ?? "none"})`);
  return coerceReview(parsed);
}

/**
 * Merge findings from every reviewer. Input: [{provider, target, ...finding}].
 * Same key = same defect; agreement = distinct providers that raised it.
 */
export function mergeFindings(list) {
  const byKey = new Map();
  for (const f of list) {
    const key = findingKey(f.target, f.category, f.location);
    let m = byKey.get(key);
    if (!m) {
      m = {
        id: findingId(key), key, target: f.target, category: normaliseCategory(f.category),
        severity: normaliseSeverity(f.severity), location: f.location ?? "",
        problem: f.problem ?? "", suggestion: f.suggestion ?? "", rationale: f.rationale ?? "",
        providers: [], confidences: [], voices: [],
      };
      byKey.set(key, m);
    }
    if (!m.providers.includes(f.provider)) m.providers.push(f.provider);
    if (SEVERITIES.indexOf(normaliseSeverity(f.severity)) < SEVERITIES.indexOf(m.severity)) m.severity = normaliseSeverity(f.severity);
    m.confidences.push(clamp(f.confidence, 0, 1, 0.5));
    m.voices.push({ provider: f.provider, problem: f.problem ?? "", suggestion: f.suggestion ?? "" });
  }
  return [...byKey.values()].map((m) => {
    const confidence = m.confidences.reduce((a, b) => a + b, 0) / m.confidences.length;
    const agreement = m.providers.length;
    const { confidences, ...rest } = m;
    void confidences;
    return { ...rest, agreement, confidence: Math.round(confidence * 100) / 100, score: scoreOf(m.severity, agreement, confidence) };
  });
}

export const scoreOf = (severity, agreement, confidence) =>
  Math.round(SEVERITY_WEIGHT[normaliseSeverity(severity)] * agreement * (0.5 + 0.5 * clamp(confidence, 0, 1, 0.5)) * 100) / 100;

/** Severity × agreement, then severity alone, then id for a stable order. */
export function rankFindings(merged) {
  return [...merged].sort((a, b) => b.score - a.score
    || SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity)
    || a.id.localeCompare(b.id));
}

/**
 * New / still open / resolved against the previous run. A finding is only
 * "resolved" if its target was REVIEWED this time and it was not raised —
 * a page skipped by --only is "not re-checked", never quietly resolved.
 * @template {{ id: string, target: string }} F
 * @param {F[] | null | undefined} previous
 * @param {F[]} current
 * @param {Iterable<string>} reviewedTargets
 * @returns {{ new: F[], open: F[], resolved: F[], unchecked: F[] }}
 */
export function diffRuns(previous, current, reviewedTargets) {
  const prevById = new Map((previous ?? []).map((f) => [f.id, f]));
  const curIds = new Set(current.map((f) => f.id));
  const reviewed = new Set(reviewedTargets);
  return {
    new: current.filter((f) => !prevById.has(f.id)),
    open: current.filter((f) => prevById.has(f.id)),
    resolved: [...prevById.values()].filter((f) => !curIds.has(f.id) && reviewed.has(f.target)),
    unchecked: [...prevById.values()].filter((f) => !curIds.has(f.id) && !reviewed.has(f.target)),
  };
}

/** The latest judgement per finding id in DECISIONS.md (last line wins). */
export function parseDecisions(markdown) {
  const status = new Map();
  const re = /(UIR-[0-9a-f]{8})\s*(?:→|->)\s*(pending|adopted|declined|deferred)\b/gi;
  for (const m of String(markdown ?? "").matchAll(re)) status.set(m[1], m[2].toLowerCase());
  return status;
}

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** Append-only "pending" entries for findings DECISIONS.md has never seen. */
export function decisionEntries(findings, runId, known) {
  return findings.filter((f) => !known.has(f.id)).map((f) => [
    `- ${f.id} → pending | run ${runId} | ${f.target} | ${f.category} | ${f.severity} | agreement ${f.agreement} (${f.providers.join(", ")})`,
    `  - where: ${oneLine(f.location) || "(unspecified)"}`,
    `  - problem: ${oneLine(f.problem)}`,
    `  - suggestion: ${oneLine(f.suggestion)}`,
  ].join("\n"));
}

/** Seconds a provider asked us to wait: Retry-After, Gemini's retryDelay, or prose. */
export function retryDelayMs(headers, bodyText) {
  const h = headers?.get ? headers.get("retry-after") : headers?.["retry-after"];
  if (h) {
    const n = Number(h);
    if (Number.isFinite(n)) return n * 1000;
    const at = Date.parse(h);
    if (Number.isFinite(at)) return Math.max(0, at - Date.now());
  }
  const s = String(bodyText ?? "");
  const m = /retryDelay["']?\s*:\s*["']?(\d+(?:\.\d+)?)\s*(ms|s)/i.exec(s)
    ?? /retry (?:again )?in (\d+(?:\.\d+)?)\s*(ms|s|seconds?)/i.exec(s);
  if (!m) return null;
  const v = Number(m[1]);
  return m[2].toLowerCase() === "ms" ? v : v * 1000;
}

/**
 * auth  → never retry, open the breaker (a bad key stays bad all run)
 * quota → never retry, open the breaker (the daily free tier is gone)
 * retry → back off and try again (429, 402 on keyless tiers, 5xx, network)
 * fatal → give up on this call only (400 etc.: our request was wrong)
 * The quota phrases are the ones pr_sentinel's llm_client.py learned.
 */
export function classifyError(status, bodyText) {
  const msg = String(bodyText ?? "").toLowerCase();
  const hay = `${msg} ${msg.replace(/\s+/g, "")}`;
  if (status === 401 || status === 403 || /api key not valid|api_key_invalid|invalid api key|unauthorized|invalid x-api-key/.test(msg)) return "auth";
  if (/insufficient_quota|quota exceeded|perdayperprojectpermodel|generate_content_free_tier_requests/.test(hay)
    || (/resource_exhausted/.test(msg) && /quota/.test(msg) && /per ?day|daily/.test(msg))
    || (/free_tier/.test(msg) && /exceeded/.test(msg) && /day/.test(msg))
    || (/current quota/.test(msg) && /exceeded/.test(msg))) return "quota";
  if (status === 429 || status === 402 || status === 408 || status >= 500 || status === 0) return "retry";
  return "fatal";
}

/**
 * Only demo/QA seed data may leave this machine. Loopback, private ranges
 * and hostnames that name a lower environment pass; anything else is
 * treated as production and needs --allow-prod.
 */
export function isLowerEnvironment(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h === "::1" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  return h.split(/[.-]/).some((label) => ["qa", "staging", "stage", "dev", "test", "preview", "demo", "sandbox"].includes(label));
}

/** Average per-category score across reviewers, for the report table. */
export function averageScores(reviews) {
  const acc = {};
  for (const r of reviews) for (const [k, v] of Object.entries(r.scores ?? {})) (acc[k] ??= []).push(v);
  return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10]));
}
