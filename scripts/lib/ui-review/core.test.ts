import { describe, expect, it } from "vitest";
import {
  classifyError, coerceReview, decisionEntries, diffRuns, extractJson, findingId, findingKey,
  isLowerEnvironment, mergeFindings, normaliseCategory, normaliseLocation, normaliseSeverity,
  parseDecisions, parseGeminiResponse, parseOpenAICompatResponse, rankFindings, retryDelayMs,
} from "./core.mjs";

/* Recorded response shapes — no network. */
const REVIEW = {
  findings: [{ category: "Colour & Contrast", severity: "high", location: "The price chip, top of card", problem: "Grey on white", suggestion: "Use slate-700", rationale: "AA", confidence: 0.9 }],
  strengths: ["Clear primary action"],
  scores: { "Colour & contrast": 4, typography: 7 },
};
const GEMINI = { candidates: [{ content: { parts: [{ text: JSON.stringify(REVIEW) }], role: "model" }, finishReason: "STOP" }] };
const GROQ = { id: "chatcmpl-1", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "```json\n" + JSON.stringify(REVIEW) + "\n```" }, finish_reason: "stop" }] };
const POLLINATIONS = { id: "pllns_1", choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(REVIEW), reasoning: "The user wants JSON…", tool_calls: [] }, finish_reason: "stop" }], model: "gpt-oss-20b", user_tier: "anonymous" };
const OPENROUTER_PARTS = { choices: [{ message: { content: [{ type: "text", text: "Here you go: " + JSON.stringify(REVIEW) + " hope that helps" }] } }] };

describe("normalisation", () => {
  it("maps any wording of a category onto the rubric's twelve", () => {
    expect(normaliseCategory("Colour & Contrast")).toBe("colour-contrast");
    expect(normaliseCategory("color")).toBe("colour-contrast");
    expect(normaliseCategory("Empty/loading/error states")).toBe("states");
    expect(normaliseCategory("Trust & money clarity")).toBe("trust-money");
    expect(normaliseCategory("typeface")).toBe("typography");
    expect(normaliseCategory("tap target size")).toBe("mobile-ergonomics");
    expect(normaliseCategory("journey friction")).toBe("workflow-friction");
    expect(normaliseCategory("")).toBe("other");
  });
  it("maps severities, defaulting to minor", () => {
    expect(normaliseSeverity("Critical")).toBe("blocker");
    expect(normaliseSeverity("high")).toBe("major");
    expect(normaliseSeverity("nit")).toBe("polish");
    expect(normaliseSeverity(undefined)).toBe("minor");
  });
  it("makes two phrasings of one location the same key", () => {
    expect(normaliseLocation("The 'Join pool' button, top of the card")).toBe(normaliseLocation("card top: join pool button"));
    expect(findingKey("home", "Color", "Hero headline")).toBe(findingKey("home", "colour & contrast", "the hero headline"));
    expect(findingId(findingKey("home", "color", "hero"))).toMatch(/^UIR-[0-9a-f]{8}$/);
  });
});

describe("parsing each provider's reply", () => {
  it("Gemini generateContent", () => {
    const r = parseGeminiResponse(GEMINI);
    expect(r.findings[0]?.category).toBe("colour-contrast");
    expect(r.findings[0]?.severity).toBe("major");
    expect(r.scores["colour-contrast"]).toBe(4);
  });
  it("Groq (fenced JSON)", () => expect(parseOpenAICompatResponse(GROQ).findings).toHaveLength(1));
  it("Pollinations (reasoning field ignored)", () => expect(parseOpenAICompatResponse(POLLINATIONS).strengths).toEqual(["Clear primary action"]));
  it("OpenRouter (content parts with prose around the JSON)", () => expect(parseOpenAICompatResponse(OPENROUTER_PARTS).findings[0]?.confidence).toBe(0.9));
  it("refuses a reply with no JSON rather than inventing an empty review", () => {
    expect(() => parseOpenAICompatResponse({ choices: [{ message: { content: "I cannot help" } }] })).toThrow(/no JSON/);
    expect(() => parseGeminiResponse({ candidates: [{ finishReason: "SAFETY" }] })).toThrow(/SAFETY/);
  });
  it("extracts JSON past think-tags and braces inside strings", () => {
    expect(extractJson('<think>{"no":1}</think> ok {"a":"}{","b":2} trailing')).toEqual({ a: "}{", b: 2 });
  });
  it("clamps confidence and scores, and drops findings with no content", () => {
    const r = coerceReview({ findings: [{ confidence: 7, problem: "x" }, { category: "copy" }], scores: { copy: 40 } });
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.confidence).toBe(1);
    expect(r.scores["copy-content"]).toBe(10);
  });
  it("keeps the owner's two verdicts, and marks a missing or odd answer as unanswered", () => {
    const r = coerceReview({ findings: [], verdict: { looksAiGenerated: "Partly", craft: "Generic card grid.", color: "Calm indigo." } });
    expect(r.verdict).toEqual({ looksAiGenerated: "partly", craft: "Generic card grid.", colour: "Calm indigo." });
    expect(coerceReview({ verdict: { looksAiGenerated: "maybe" } }).verdict.looksAiGenerated).toBe("unanswered");
    expect(coerceReview({}).verdict).toEqual({ looksAiGenerated: "unanswered", craft: "", colour: "" });
  });
});

describe("merging and ranking", () => {
  const f = (provider: string, severity: string, location: string, confidence = 0.8) =>
    ({ provider, target: "home", category: "colour", severity, location, problem: "p", suggestion: "s", confidence });
  it("counts distinct providers that agree and keeps the worst severity", () => {
    const merged = mergeFindings([f("gemini", "minor", "hero headline"), f("groq", "major", "Hero headline."), f("groq", "minor", "the hero headline")]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.agreement).toBe(2);
    expect(merged[0]?.severity).toBe("major");
  });
  it("ranks severity × agreement", () => {
    const ranked = rankFindings(mergeFindings([
      f("gemini", "blocker", "pay button"),
      f("gemini", "minor", "footer"), f("groq", "minor", "footer"), f("claude", "minor", "footer"),
      f("gemini", "polish", "icon"),
    ]));
    expect(ranked.map((x) => x.location)).toEqual(["pay button", "footer", "icon"]);
  });
});

describe("diff and decisions", () => {
  const cur = mergeFindings([{ provider: "claude", target: "home", category: "copy", severity: "minor", location: "hero", problem: "vague", suggestion: "say what it is", confidence: 0.7 }]);
  it("only calls a finding resolved when its target was reviewed again", () => {
    const prev = [{ id: "UIR-aaaaaaaa", target: "home" }, { id: "UIR-bbbbbbbb", target: "admin-flags" }, { id: cur[0]!.id, target: "home" }];
    const d = diffRuns(prev, cur, ["home"]);
    expect(d.open.map((x) => x.id)).toEqual([cur[0]!.id]);
    expect(d.resolved.map((x) => x.id)).toEqual(["UIR-aaaaaaaa"]);
    expect(d.unchecked.map((x) => x.id)).toEqual(["UIR-bbbbbbbb"]);
  });
  it("appends only ids DECISIONS.md has never seen, and reads the latest judgement", () => {
    const md = `- ${cur[0]!.id} → pending | run 1\n- ${cur[0]!.id} → declined | reason: brand voice\n- UIR-cccccccc -> adopted | fixed in src/x.tsx`;
    const known = parseDecisions(md);
    expect(known.get(cur[0]!.id)).toBe("declined");
    expect(known.get("UIR-cccccccc")).toBe("adopted");
    expect(decisionEntries(cur, "r2", known)).toEqual([]);
    expect(decisionEntries(cur, "r2", new Map())[0]).toMatch(/→ pending \| run r2 \| home \| copy-content/);
  });
});

describe("rate limits, breakers and the production guard", () => {
  it("reads Retry-After, Gemini's retryDelay and prose hints", () => {
    expect(retryDelayMs(new Headers({ "retry-after": "7" }), "")).toBe(7000);
    expect(retryDelayMs(null, '{"error":{"details":[{"retryDelay":"12s"}]}}')).toBe(12000);
    expect(retryDelayMs(null, "Please retry in 850ms")).toBe(850);
    expect(retryDelayMs(null, "nothing here")).toBeNull();
  });
  it("opens the breaker on auth and hard quota, retries 429/402/5xx", () => {
    expect(classifyError(401, "")).toBe("auth");
    expect(classifyError(400, "API key not valid. Please pass a valid API key.")).toBe("auth");
    expect(classifyError(429, "Quota exceeded for metric generate_content_free_tier_requests, limit: 20 per day")).toBe("quota");
    expect(classifyError(429, "Rate limit exceeded")).toBe("retry");
    expect(classifyError(402, "Payment Required")).toBe("retry");
    expect(classifyError(503, "")).toBe("retry");
    expect(classifyError(400, "bad request")).toBe("fatal");
  });
  it("lets only local and named lower environments through", () => {
    expect(isLowerEnvironment("http://localhost:4100")).toBe(true);
    expect(isLowerEnvironment("http://127.0.0.1:3000")).toBe(true);
    expect(isLowerEnvironment("http://192.168.1.20:3000")).toBe(true);
    expect(isLowerEnvironment("https://aimrally-qa.onrender.com")).toBe(true);
    expect(isLowerEnvironment("https://aimrally.in")).toBe(false);
    expect(isLowerEnvironment("https://www.example.com")).toBe(false);
    expect(isLowerEnvironment("not a url")).toBe(false);
  });
});
