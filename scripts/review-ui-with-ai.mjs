/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AI-ASSISTED UI/UX REVIEW LOOP — a dev tool, never product code
 * ═══════════════════════════════════════════════════════════════════════
 *  node scripts/review-ui-with-ai.mjs <baseUrl>
 *       [--pages tests/ui-review/pages.json] [--journeys tests/ui-review/journeys.json]
 *       [--only id,id] [--providers pollinations,gemini,groq,openrouter]
 *       [--dry-run] [--allow-prod] [--allow-mutations] [--no-journeys] [--no-pages]
 *  node scripts/review-ui-with-ai.mjs --aggregate <runId>     re-merge a run after
 *       reviewers have dropped JSON into reports/ui-review/<runId>/reviewers/
 *
 *  Captures every page at 390 and 1280 (full page, capped at 4000px) and every
 *  journey at 390, then asks each CONFIGURED reviewer for findings against
 *  tests/ui-review/rubric.md, merges them, ranks by severity × agreement,
 *  diffs against the previous run and appends NEW findings to
 *  docs/ui-review/DECISIONS.md as `pending`. docs/UI_REVIEW_LOOP.md is the guide.
 *
 *  ⚠️  READ-ONLY AGAINST THE SERVER. It signs in as a persona and takes
 *      screenshots. It never toggles a flag, and a journey action marked
 *      `"mutates": true` is SKIPPED unless --allow-mutations is passed —
 *      dev servers here are shared, and a "join" click changes pool counts
 *      that other probes assert on.
 *  ⚠️  ONLY DEMO/QA DATA LEAVES THE MACHINE. A host that is not loopback, a
 *      private range or a named lower environment is refused without
 *      --allow-prod. Free tiers may retain what they are sent.
 *  ⚠️  KEYS ARE NEVER PRINTED. They are read from env/.env.local, sent in a
 *      header (never a URL), and scrubbed from any error text we log.
 */
import { chromium } from "playwright";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { cookiesFor, driverOf } from "./lib/session.mjs";
import * as core from "./lib/ui-review/core.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const VALUE_OPTS = new Set(["--pages", "--journeys", "--only", "--providers", "--aggregate"]);
const has = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const positional = argv.filter((a, i) => !a.startsWith("--") && !VALUE_OPTS.has(argv[i - 1]));

function envLocal() {
  const p = join(ROOT, ".env.local");
  if (!existsSync(p)) return {};
  return Object.fromEntries(readFileSync(p, "utf8").split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(l)).filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]));
}
const ENV = { ...envLocal(), ...process.env };
const SECRETS = ["GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"].map((k) => ENV[k]).filter((v) => v && v.length > 6);
const scrub = (s) => SECRETS.reduce((acc, k) => acc.split(k).join("[redacted]"), String(s ?? ""));
const log = (...a) => console.log(...a.map(scrub));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REPORTS = join(ROOT, "reports", "ui-review");
const DECISIONS = join(ROOT, "docs", "ui-review", "DECISIONS.md");
const RUBRIC = join(ROOT, "tests", "ui-review", "rubric.md");
const WIDTHS = [390, 1280];
const TILE_H = { 390: 844, 1280: 900 };
const CAP_H = 4000;
const TEXT_LIMIT = Number(ENV.UI_REVIEW_TEXT_LIMIT ?? 14000);
const MAX_CALLS = Number(ENV.UI_REVIEW_MAX_CALLS ?? 60);

/* ── providers ─────────────────────────────────────────────────────────── */
const PROVIDERS = {
  pollinations: {
    keyless: true, vision: false, maxImages: 0,
    model: ENV.UI_REVIEW_POLLINATIONS_MODEL ?? "openai",
    minIntervalMs: Number(ENV.UI_REVIEW_POLLINATIONS_INTERVAL_MS ?? 20_000),
  },
  // gemini-2.5-flash: a stable model id, vision-capable, and the one confirmed
  // to answer with this machine's GEMINI_API_KEY (6 Oct 2026). Override per run
  // with UI_REVIEW_GEMINI_MODEL rather than editing this line.
  gemini: { keyEnv: "GEMINI_API_KEY", vision: true, maxImages: 6, model: ENV.UI_REVIEW_GEMINI_MODEL ?? "gemini-2.5-flash", minIntervalMs: 6_500 },
  groq: { keyEnv: "GROQ_API_KEY", vision: true, maxImages: 2, model: ENV.UI_REVIEW_GROQ_MODEL ?? "qwen/qwen3.8-27b", minIntervalMs: 20_000 },
  openrouter: { keyEnv: "OPENROUTER_API_KEY", vision: true, maxImages: 3, model: ENV.UI_REVIEW_OPENROUTER_MODEL ?? "google/gemma-4-31b-it:free", minIntervalMs: 4_000 },
};
const configured = (name) => PROVIDERS[name].keyless || Boolean(ENV[PROVIDERS[name].keyEnv]);

class ProviderError extends Error {
  constructor(kind, status, text) { super(`${kind} (HTTP ${status}): ${scrub(text).slice(0, 300)}`); this.kind = kind; this.status = status; }
}

const breaker = {};
const lastCall = {};
const usagePath = join(REPORTS, ".usage.json");
const today = new Date().toISOString().slice(0, 10);
function usage() { try { return JSON.parse(readFileSync(usagePath, "utf8")); } catch { return {}; } }
function callsToday() { return Object.values(usage()[today] ?? {}).reduce((a, b) => a + b, 0); }
function countCall(provider) {
  const u = usage();
  u[today] ??= {};
  u[today][provider] = (u[today][provider] ?? 0) + 1;
  mkdirSync(REPORTS, { recursive: true });
  writeFileSync(usagePath, JSON.stringify(u, null, 2));
}

async function postJson(provider, url, headers, body) {
  const p = PROVIDERS[provider];
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (breaker[provider]) throw new ProviderError(breaker[provider], 0, "circuit open earlier in this run");
    if (callsToday() >= MAX_CALLS) { breaker[provider] = "cap"; throw new ProviderError("cap", 0, `UI_REVIEW_MAX_CALLS=${MAX_CALLS} reached for ${today}`); }
    const wait = (lastCall[provider] ?? 0) + p.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall[provider] = Date.now();
    let status = 0, text = "", resHeaders = null;
    try {
      const r = await fetch(url, {
        method: "POST", headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body), signal: AbortSignal.timeout(180_000),
      });
      status = r.status; resHeaders = r.headers; text = await r.text();
    } catch (e) { text = `${e?.message ?? e} ${e?.cause?.code ?? ""}`; }
    countCall(provider);
    if (status >= 200 && status < 300) {
      try { return JSON.parse(text); } catch { throw new ProviderError("fatal", status, `non-JSON body: ${text.slice(0, 120)}`); }
    }
    const kind = core.classifyError(status, text);
    if (kind === "auth" || kind === "quota") { breaker[provider] = kind; throw new ProviderError(kind, status, text); }
    if (kind === "fatal" || attempt === 3) throw new ProviderError(kind, status, text);
    const hinted = core.retryDelayMs(resHeaders, text);
    const backoff = Math.min(hinted ?? p.minIntervalMs * 2 ** attempt, 120_000);
    log(`      ${provider}: HTTP ${status} — waiting ${Math.round(backoff / 1000)}s (attempt ${attempt}/3)`);
    await sleep(backoff);
  }
  throw new ProviderError("retry", 0, "unreachable");
}

const b64 = (file) => readFileSync(file).toString("base64");

async function callProvider(name, system, text, images) {
  const p = PROVIDERS[name];
  const imgs = p.vision ? images.slice(0, p.maxImages) : [];
  if (name === "gemini") {
    const json = await postJson(name, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(p.model)}:generateContent`,
      { "x-goog-api-key": ENV.GEMINI_API_KEY }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: "user", parts: [{ text }, ...imgs.map((f) => ({ inline_data: { mime_type: "image/png", data: b64(f) } }))] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      });
    return { review: core.parseGeminiResponse(json), raw: json };
  }
  const endpoints = {
    pollinations: ["https://text.pollinations.ai/openai", {}],
    groq: ["https://api.groq.com/openai/v1/chat/completions", { authorization: `Bearer ${ENV.GROQ_API_KEY}` }],
    openrouter: ["https://openrouter.ai/api/v1/chat/completions", { authorization: `Bearer ${ENV.OPENROUTER_API_KEY}`, "x-title": "ui-review-loop (dev tool)" }],
  };
  const [url, headers] = endpoints[name];
  const content = imgs.length
    ? [{ type: "text", text }, ...imgs.map((f) => ({ type: "image_url", image_url: { url: `data:image/png;base64,${b64(f)}` } }))]
    : text;
  const body = {
    model: p.model,
    messages: [{ role: "system", content: system }, { role: "user", content }],
    response_format: { type: "json_object" },
    // Without an explicit budget Pollinations used its small default and cut
    // every review off mid-JSON (finish_reason=length, 0/25 on 6 Oct).
    max_tokens: 4096,
    // Pollinations' legacy API keeps a request off its public feed only when asked.
    ...(name === "pollinations" ? { private: true } : { temperature: 0.2 }),
  };
  const json = await postJson(name, url, headers, body);
  return { review: core.parseOpenAICompatResponse(json), raw: json };
}

/* ── capture ───────────────────────────────────────────────────────────── */
function describeInPage() {
  const vw = window.innerWidth;
  const all = Array.from(document.body.querySelectorAll("*")).slice(0, 12000);
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05;
  };
  const rgb = (s) => {
    const m = /rgba?\(([^)]+)\)/.exec(s || "");
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const bgOf = (el) => {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== "none") return { image: true };
      const c = rgb(cs.backgroundColor);
      if (c && c.a >= 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  };
  const fams = {}, sizes = {}, pairs = {};
  let chars = 0, textEls = 0;
  for (const el of all) {
    if (textEls >= 4000) break;
    const direct = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(" ").trim();
    if (!direct || !shown(el)) continue;
    textEls++;
    const cs = getComputedStyle(el);
    const n = direct.length;
    chars += n;
    const fam = cs.fontFamily.split(",")[0].replace(/["']/g, "").trim();
    fams[fam] = (fams[fam] || 0) + n;
    const size = parseFloat(cs.fontSize);
    const sk = `${Math.round(size)}px/${cs.fontWeight}`;
    sizes[sk] = (sizes[sk] || 0) + n;
    const fg = rgb(cs.color), bg = bgOf(el);
    if (fg && !bg.image) {
      const a = fg.a ?? 1;
      const f = { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a) };
      const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
      const key = `${hex(f)} on ${hex(bg)}`;
      const p = pairs[key] || (pairs[key] = { pair: key, chars: 0, ratio: Math.round(ratio(f, bg) * 100) / 100, needs: 3, sample: direct.slice(0, 40) });
      p.chars += n;
      if (!large) p.needs = 4.5; // a pair is held to the strictest text it carries
    }
  }
  const pct = (v) => Math.round((v / Math.max(1, chars)) * 100);
  const top = (o, k) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, k).map(([name, v]) => `${name} ${pct(v)}%`);
  const pairList = Object.values(pairs).sort((a, b) => b.chars - a.chars);

  const small = [];
  let interactive = 0;
  for (const el of document.querySelectorAll('a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=checkbox],[role=switch],[role=menuitem]')) {
    if (!shown(el)) continue;
    interactive++;
    const r = el.getBoundingClientRect();
    if (r.width < 44 || r.height < 44) {
      const parentText = (el.parentElement?.textContent || "").trim().length;
      const inline = el.tagName === "A" && parentText > (el.textContent || "").trim().length + 12;
      small.push(`"${(el.getAttribute("aria-label") || el.innerText || el.getAttribute("placeholder") || el.getAttribute("title") || el.tagName).trim().replace(/\s+/g, " ").slice(0, 40)}" ${Math.round(r.width)}×${Math.round(r.height)}${inline ? " (inline link)" : ""}`);
    }
  }
  const docW = document.documentElement.scrollWidth;
  const offenders = [];
  if (docW > vw + 1) {
    for (const el of all) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0 && shown(el)) {
        const cls = typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
        offenders.push(`${el.tagName.toLowerCase()}${cls} → ${Math.round(r.right)}px "${(el.innerText || "").trim().slice(0, 30).replace(/\s+/g, " ")}"`);
        if (offenders.length >= 6) break;
      }
    }
  }
  const cards = Array.from(document.querySelectorAll('article,[class*="card" i],[data-card]')).filter(shown).slice(0, 300);
  const badgeSel = '[class*="badge" i],[class*="chip" i],[class*="pill" i],[data-badge],[data-chip]';
  let maxB = 0, busiest = "", totalB = 0;
  for (const c of cards) {
    const n = c.querySelectorAll(badgeSel).length;
    totalB += n;
    if (n > maxB) { maxB = n; busiest = (c.innerText || "").trim().split("\n")[0].slice(0, 50); }
  }
  const imgs = Array.from(document.images).filter(shown);
  const body = document.body.innerText || "";
  const states = [];
  const take = (re, kind) => { const m = re.exec(body); if (m) states.push(`${kind}: "${body.slice(Math.max(0, m.index - 30), m.index + 70).replace(/\s+/g, " ").trim()}"`); };
  take(/\b(no (results|classes|sessions|pools|campaigns|notifications|matches|orders)|nothing (here|yet|to show)|is empty)\b/i, "empty");
  take(/\b(loading|please wait|fetching)\b/i, "loading");
  take(/\b(something went wrong|failed to|could not|couldn't|not found|404|try again)\b/i, "error");
  return {
    title: document.title, width: vw, height: document.documentElement.scrollHeight,
    typography: { families: top(fams, 4), sizes: top(sizes, 10), textElements: textEls },
    colours: {
      top: pairList.slice(0, 8).map((p) => `${p.pair} ${p.ratio}:1 (${pct(p.chars)}% of text)`),
      belowAA: pairList.filter((p) => p.ratio < p.needs).slice(0, 8).map((p) => `${p.pair} ${p.ratio}:1 needs ${p.needs} — "${p.sample}"`),
    },
    tapTargets: { interactive, under44: small.length, samples: small.slice(0, 14) },
    overflow: { px: Math.max(0, docW - vw), offenders },
    badges: { cards: cards.length, maxInOneCard: maxB, busiestCard: busiest, avgPerCard: cards.length ? Math.round((totalB / cards.length) * 10) / 10 : 0 },
    images: { visible: imgs.length, missingAlt: imgs.filter((i) => !i.hasAttribute("alt")).map((i) => (i.currentSrc || i.src || "").split("/").pop().slice(0, 50)).slice(0, 8), decorative: imgs.filter((i) => i.getAttribute("alt") === "").length },
    states, busyIndicators: document.querySelectorAll('[aria-busy="true"],[class*="skeleton" i],[class*="animate-pulse"]').length,
  };
}

async function settle(page) {
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
  await page.waitForTimeout(700);
}

async function shoot(page, dir, stem, width) {
  const h = Math.min(CAP_H, await page.evaluate(() => document.documentElement.scrollHeight));
  const full = join(dir, `${stem}@${width}.png`);
  await page.screenshot({ path: full, fullPage: true, clip: { x: 0, y: 0, width, height: Math.max(1, h) } })
    .catch(() => page.screenshot({ path: full }));
  const tiles = [];
  const th = TILE_H[width] ?? 900;
  for (let y = 0, i = 1; y < h && i <= 5; y += th, i++) {
    const f = join(dir, `${stem}@${width}-${i}.png`);
    await page.screenshot({ path: f, fullPage: true, clip: { x: 0, y, width, height: Math.min(th, h - y) } }).catch(() => {});
    if (existsSync(f)) tiles.push(f);
  }
  return { full, tiles, capturedHeight: h };
}

async function captureView(page, url, dir, stem, width) {
  let status = 0, error = null;
  try {
    const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 120_000 });
    status = res?.status() ?? 0;
  } catch (e) { error = String(e?.message ?? e).split("\n")[0]; }
  await settle(page);
  return describeCurrent(page, dir, stem, width, { status, error });
}

async function describeCurrent(page, dir, stem, width, extra = {}) {
  const metrics = await page.evaluate(describeInPage).catch((e) => ({ error: String(e?.message ?? e) }));
  const aria = await page.locator("body").ariaSnapshot({ timeout: 15_000 }).catch(() => "");
  const shots = await shoot(page, dir, stem, width);
  return { width, path: new URL(page.url()).pathname + new URL(page.url()).search, ...extra, metrics, aria, shots };
}

/* ── prompt text ───────────────────────────────────────────────────────── */
function metricsText(v) {
  const m = v.metrics ?? {};
  if (m.error) return `(metrics unavailable: ${m.error})`;
  return [
    `HTTP ${v.status ?? "?"}${v.error ? ` (navigation error: ${v.error})` : ""} · page height ${m.height}px · title "${m.title}"`,
    `Typography — families: ${m.typography.families.join(", ") || "none"}; sizes/weights by share of text: ${m.typography.sizes.join(", ")}`,
    `Colour pairs (text on background, WCAG ratio): ${m.colours.top.join("; ") || "none measured"}`,
    `Below WCAG AA: ${m.colours.belowAA.join("; ") || "none"}`,
    `Tap targets: ${m.tapTargets.interactive} interactive, ${m.tapTargets.under44} smaller than 44px${m.tapTargets.samples.length ? ": " + m.tapTargets.samples.join(", ") : ""}`,
    `Horizontal overflow: ${m.overflow.px ? `${m.overflow.px}px — ${m.overflow.offenders.join("; ")}` : "none"}`,
    `Badges/chips: ${m.badges.cards} cards, at most ${m.badges.maxInOneCard} in one card${m.badges.busiestCard ? ` ("${m.badges.busiestCard}")` : ""}, average ${m.badges.avgPerCard}`,
    `Images: ${m.images.visible} visible, ${m.images.missingAlt.length} without alt${m.images.missingAlt.length ? ` (${m.images.missingAlt.join(", ")})` : ""}, ${m.images.decorative} marked decorative`,
    `States seen: ${m.states.join("; ") || "none"}; busy/skeleton indicators: ${m.busyIndicators}`,
  ].join("\n");
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}\n… [truncated ${s.length - n} chars]` : s);

function pageText(target, views) {
  const [mobile, desktop] = views;
  const mobileLines = new Set((mobile?.aria ?? "").split("\n").map((l) => l.trim()));
  const onlyDesktop = (desktop?.aria ?? "").split("\n").map((l) => l.trim()).filter((l) => l && !mobileLines.has(l));
  const parts = [
    `# Page review: "${target.id}" — ${target.path}`,
    `Viewer: ${target.persona ? `signed in as the "${target.persona}" demo persona` : "signed out"}`,
    `Purpose: ${target.purpose}`,
    ...views.map((v) => `\n## Measured at ${v.width}px wide\n${metricsText(v)}`),
    `\n## Visible text and roles at 390px, in reading order (accessibility snapshot)\n${clip(mobile?.aria ?? "", 7000)}`,
    `\n## Present only at 1280px\n${clip(onlyDesktop.join("\n"), 1500) || "(nothing beyond the 390px content)"}`,
  ];
  return clip(parts.join("\n"), TEXT_LIMIT);
}

function journeyText(journey, steps) {
  const per = Math.max(900, Math.floor((TEXT_LIMIT - 2500) / Math.max(1, steps.length)));
  const parts = [
    `# Journey review: "${journey.id}"`,
    `Viewer: ${journey.persona ? `the "${journey.persona}" demo persona` : "signed out"} at 390px (mobile-first)`,
    `Goal: ${journey.goal}`,
    `Critique friction, dead ends, missing feedback, confusing copy, trust gaps and whether the use case is covered end to end.`,
    ...steps.map((s, i) => [
      `\n## Step ${i + 1}: ${s.note ?? ""}`,
      `Path: ${s.path ?? "(same page)"}${s.actionTaken ? ` · action: ${s.actionTaken}` : ""}${s.skipped ? ` · ${s.skipped}` : ""}`,
      metricsText(s.view),
      clip(s.view.aria ?? "", per),
    ].join("\n")),
  ];
  return clip(parts.join("\n"), TEXT_LIMIT);
}

function systemPrompt(rubric) {
  return `${rubric}\n\nRespond with ONE JSON object and nothing else, exactly this shape:\n` +
    `{"findings":[{"category":"<one of the categories above>","severity":"blocker|major|minor|polish","location":"<where on the screen>","problem":"<what is wrong>","suggestion":"<the concrete change>","rationale":"<why it matters for these users>","confidence":0.0}],` +
    `"strengths":["<what works and should be kept>"],"scores":{"<category>":1},` +
    `"verdict":{"looksAiGenerated":"yes|partly|no","craft":"<does this screen look generated by an AI tool, or designed and built by real designers and developers? Name the specific giveaways either way>","colour":"<your honest view of the colour palette: harmony, what each colour means, contrast, and whether it feels trustworthy for paying money>"}}\n` +
    `Scores are 1-10 per category you could judge. At most 12 findings, the most important first. Do not critique the product name.\n` +
    `The "verdict" is REQUIRED and must be candid: the owner asked these two questions directly. Do not flatter.`;
}

/* ── aggregation & reporting ───────────────────────────────────────────── */
function loadReviewerFiles(runDir) {
  const dir = join(runDir, "reviewers");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    try {
      const j = JSON.parse(readFileSync(join(dir, f), "utf8"));
      const reviews = Array.isArray(j) ? j : Array.isArray(j.reviews) ? j.reviews : [j];
      for (const r of reviews) {
        if (!r?.target) continue;
        out.push({ provider: r.provider ?? j.provider ?? "claude", target: r.target, file: f, ...core.coerceReview(r) });
      }
    } catch (e) { log(`  ! reviewers/${f}: ${e.message}`); }
  }
  return out;
}

function previousRun(runId) {
  if (!existsSync(REPORTS)) return null;
  const ids = readdirSync(REPORTS).filter((n) => /^\d{8}-\d{6}$/.test(n) && n < runId).sort().reverse();
  for (const id of ids) {
    try {
      const j = JSON.parse(readFileSync(join(REPORTS, id, "report.json"), "utf8"));
      if (j.reviewSources > 0) return j;
    } catch { /* not a finished run */ }
  }
  return null;
}

function aggregate(runDir, meta) {
  const reviews = [...(meta.providerReviews ?? []), ...loadReviewerFiles(runDir)];
  const flat = reviews.flatMap((r) => r.findings.map((f) => ({ ...f, provider: r.provider, target: r.target })));
  const ranked = core.rankFindings(core.mergeFindings(flat));
  const known = core.parseDecisions(existsSync(DECISIONS) ? readFileSync(DECISIONS, "utf8") : "");
  const prev = previousRun(meta.runId);
  const reviewedTargets = [...new Set(reviews.map((r) => r.target))];
  const diff = core.diffRuns(prev?.findings ?? [], ranked, reviewedTargets);
  for (const f of ranked) f.decision = known.get(f.id) ?? "new";

  const entries = core.decisionEntries(ranked, meta.runId, known);
  if (entries.length) {
    mkdirSync(join(ROOT, "docs", "ui-review"), { recursive: true });
    if (!existsSync(DECISIONS)) writeFileSync(DECISIONS, "# UI review decisions\n\nAppend-only. See docs/UI_REVIEW_LOOP.md.\n");
    appendFileSync(DECISIONS, `\n## Run ${meta.runId} — ${entries.length} new finding(s)\n\n${entries.join("\n")}\n`);
  }

  const report = {
    ...meta, providerReviews: undefined,
    reviewSources: reviews.length, previousRunId: prev?.runId ?? null,
    scores: Object.fromEntries(reviewedTargets.map((t) => [t, core.averageScores(reviews.filter((r) => r.target === t))])),
    strengths: reviews.flatMap((r) => r.strengths.map((s) => ({ target: r.target, provider: r.provider, text: s }))),
    verdicts: reviews
      .filter((r) => r.verdict && (r.verdict.looksAiGenerated !== "unanswered" || r.verdict.craft || r.verdict.colour))
      .map((r) => ({ target: r.target, provider: r.provider, ...r.verdict })),
    findings: ranked,
    diff: { new: diff.new.map((f) => f.id), open: diff.open.map((f) => f.id), resolved: diff.resolved.map((f) => ({ id: f.id, target: f.target, problem: f.problem })), unchecked: diff.unchecked.length },
    decisionsAppended: entries.length,
  };
  writeFileSync(join(runDir, "report.json"), JSON.stringify(report, null, 2));
  writeFileSync(join(runDir, "report.md"), reportMarkdown(report, runDir));
  return report;
}

function reportMarkdown(r, runDir) {
  const rel = (f) => relative(runDir, f).replace(/\\/g, "/");
  const L = [];
  L.push(`# UI review — run ${r.runId}`, "");
  L.push(`- Server: ${r.base} (driver: ${r.driver}) · ${r.dryRun ? "**DRY RUN — no provider was called**" : "live run"}`);
  const called = Object.entries(r.providers).filter(([, s]) => s.calls > 0).map(([n, s]) => `${n} (${s.model}, ${s.ok}/${s.calls} ok)`);
  L.push(`- Providers called: ${called.join(", ") || (r.dryRun ? "none (dry run)" : "none")}`);
  const ready = Object.entries(r.providers).filter(([, s]) => s.configured).map(([n]) => n);
  L.push(`- Configured: ${ready.join(", ") || "no providers configured"} · not configured (no key): ${Object.entries(r.providers).filter(([, s]) => !s.configured).map(([n]) => n).join(", ") || "—"}`);
  for (const [n, s] of Object.entries(r.providers)) if (s.errors.length) L.push(`- ${n} errors: ${s.errors.slice(0, 3).join(" · ")}`);
  L.push(`- Targets: ${r.targets.length} (${r.targets.map((t) => t.id).join(", ")})`);
  L.push(`- Review sources merged: ${r.reviewSources} (provider replies + reviewers/*.json) · previous run: ${r.previousRunId ?? "none"}`);
  L.push(`- Diff: ${r.diff.new.length} new · ${r.diff.open.length} still open · ${r.diff.resolved.length} resolved · ${r.diff.unchecked} not re-checked`);
  L.push(`- Appended to docs/ui-review/DECISIONS.md: ${r.decisionsAppended} pending entr${r.decisionsAppended === 1 ? "y" : "ies"}`);
  L.push(`- Visual pack for human/Claude reviewers: \`visual-pack/README.md\`; drop reviewer JSON in \`reviewers/\` then run \`node scripts/review-ui-with-ai.mjs --aggregate ${r.runId}\``, "");
  if (r.findings.length) {
    L.push(`## Ranked findings (severity × agreement)`, "", `| # | id | target | severity | category | agree | where | problem | suggestion | status |`, `|---|---|---|---|---|---|---|---|---|---|`);
    r.findings.forEach((f, i) => L.push(`| ${i + 1} | ${f.id} | ${f.target} | ${f.severity} | ${f.category} | ${f.agreement} (${f.providers.join("+")}) | ${f.location.replace(/\|/g, "/")} | ${f.problem.replace(/\|/g, "/")} | ${f.suggestion.replace(/\|/g, "/")} | ${r.diff.new.includes(f.id) ? "new" : "open"} · ${f.decision} |`));
    L.push("");
  } else {
    L.push(r.dryRun ? `_No findings: this was a dry run. The prompts that would have been sent are in \`prompts/\`._` : `_No findings returned._`, "");
  }
  if (r.diff.resolved.length) { L.push(`## Resolved since ${r.previousRunId}`, ""); for (const f of r.diff.resolved) L.push(`- ${f.id} (${f.target}): ${f.problem}`); L.push(""); }
  if (r.verdicts?.length) {
    const tally = (k) => r.verdicts.filter((v) => v.looksAiGenerated === k).length;
    L.push(`## The owner's two questions: AI-generated or handcrafted? And the colours?`, "",
      `Looks AI-generated — yes: ${tally("yes")} · partly: ${tally("partly")} · no: ${tally("no")} · unanswered: ${tally("unanswered")}`, "");
    for (const v of r.verdicts) {
      L.push(`### ${v.target} (${v.provider}) — looks AI-generated: **${v.looksAiGenerated}**`, "", `- Craft: ${v.craft || "(no answer)"}`, `- Colour: ${v.colour || "(no answer)"}`, "");
    }
  }
  if (r.strengths.length) { L.push(`## Strengths to keep`, ""); for (const s of r.strengths.slice(0, 40)) L.push(`- **${s.target}** (${s.provider}): ${s.text}`); L.push(""); }
  L.push(`## Targets`, "");
  for (const t of r.targets) {
    L.push(`### ${t.kind} \`${t.id}\` — ${t.path ?? t.goal}`, "");
    if (t.shots?.length) L.push(t.shots.map((f) => `[${rel(f).split("/").pop()}](${rel(f)})`).join(" · "));
    const sc = r.scores[t.id];
    if (sc && Object.keys(sc).length) L.push("", `Scores: ${Object.entries(sc).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    if (t.notes?.length) L.push("", ...t.notes.map((n) => `- ${n}`));
    L.push("");
  }
  return L.join("\n");
}

function visualPack(runDir, runId, rubric, targets) {
  const dir = join(runDir, "visual-pack");
  mkdirSync(dir, { recursive: true });
  mkdirSync(join(runDir, "reviewers"), { recursive: true });
  const rel = (f) => relative(dir, f).replace(/\\/g, "/");
  const L = [`# Visual pack — run ${runId}`, "",
    `For a reviewer who can SEE (Claude, a designer). Read each tile, judge it against the rubric below, and write ONE JSON file to`,
    `\`reports/ui-review/${runId}/reviewers/<your-name>.json\`:`, "",
    "```json", `{ "provider": "claude", "reviews": [ { "target": "<page or journey id>", "findings": [ { "category": "typography", "severity": "major", "location": "…", "problem": "…", "suggestion": "…", "rationale": "…", "confidence": 0.8 } ], "strengths": ["…"], "scores": { "typography": 7 } } ] }`, "```", "",
    `Then: \`node scripts/review-ui-with-ai.mjs --aggregate ${runId}\` merges it with the machine reviewers and appends new findings to docs/ui-review/DECISIONS.md.`,
    `Tiles are viewport-height slices of the full page (390px: 844px tall, 1280px: 900px tall), top to bottom.`, "", "---", "", rubric, "", "---", "", "## Targets", ""];
  for (const t of targets) {
    L.push(`### \`${t.id}\` (${t.kind}) — ${t.kind === "page" ? t.path : t.goal}`, `Viewer: ${t.persona ?? "signed out"} · ${t.purpose ?? ""}`, "");
    for (const [label, tiles] of t.tileGroups) L.push(`- ${label}: ${tiles.map((f) => `[${f.split(/[\\/]/).pop()}](${rel(f)})`).join(" · ") || "(no capture)"}`);
    L.push("");
  }
  writeFileSync(join(dir, "README.md"), L.join("\n"));
}

/* ── main ──────────────────────────────────────────────────────────────── */
async function main() {
  if (has("--aggregate")) {
    const runId = opt("--aggregate");
    const runDir = join(REPORTS, runId);
    const prior = JSON.parse(readFileSync(join(runDir, "report.json"), "utf8"));
    const results = existsSync(join(runDir, "provider-reviews.json")) ? JSON.parse(readFileSync(join(runDir, "provider-reviews.json"), "utf8")) : [];
    const r = aggregate(runDir, { ...prior, findings: undefined, providerReviews: results });
    log(`re-aggregated ${runId}: ${r.findings.length} findings from ${r.reviewSources} sources, ${r.decisionsAppended} appended to DECISIONS.md`);
    return;
  }
  const base = (positional[0] ?? "").replace(/\/$/, "");
  if (!/^https?:\/\//.test(base)) { console.error("usage: node scripts/review-ui-with-ai.mjs <baseUrl> [--dry-run] [--only ids] [--providers list]"); process.exit(2); }
  if (!core.isLowerEnvironment(base) && !has("--allow-prod")) {
    console.error(`REFUSED: ${base} does not look like a local or QA host. Only demo/QA seed data may be sent to reviewers. Pass --allow-prod to override.`);
    process.exit(2);
  }
  const DRY = has("--dry-run");
  const health = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(60_000) }).then((r) => r.json()).catch(() => null);
  if (health?.data?.deploymentProfile === "production" && !has("--allow-prod")) {
    console.error(`REFUSED: ${base} reports deploymentProfile=production. Pass --allow-prod to override.`);
    process.exit(2);
  }
  const home = await fetch(`${base}/`, { signal: AbortSignal.timeout(120_000) }).catch(() => null);
  const homeBody = home ? await home.text() : "";
  if (!home || !/text\/html/.test(home.headers.get("content-type") ?? "") || homeBody.length < 200) {
    console.error(`REFUSED: ${base}/ did not answer with a non-empty text/html body — a wedged dev server answers 200 with nothing.`);
    process.exit(2);
  }
  const driver = await driverOf(base);

  const only = new Set((opt("--only", "") || "").split(",").map((s) => s.trim()).filter(Boolean));
  const pick = (list) => (only.size ? list.filter((x) => only.has(x.id)) : list);
  const pages = has("--no-pages") ? [] : pick(JSON.parse(readFileSync(join(ROOT, opt("--pages", "tests/ui-review/pages.json")), "utf8")).pages);
  const journeys = has("--no-journeys") ? [] : pick(JSON.parse(readFileSync(join(ROOT, opt("--journeys", "tests/ui-review/journeys.json")), "utf8")).journeys);
  const rubric = readFileSync(RUBRIC, "utf8");
  const wanted = opt("--providers", "pollinations,gemini,groq,openrouter").split(",").map((s) => s.trim()).filter((n) => PROVIDERS[n]);

  const d = new Date();
  const runId = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}${String(d.getSeconds()).padStart(2, "0")}`;
  const runDir = join(REPORTS, runId);
  const shotsDir = join(runDir, "shots"), promptsDir = join(runDir, "prompts"), rawDir = join(runDir, "raw");
  for (const p of [shotsDir, promptsDir, rawDir]) mkdirSync(p, { recursive: true });

  const status = Object.fromEntries(Object.keys(PROVIDERS).map((n) => [n, {
    model: PROVIDERS[n].model, configured: configured(n), selected: wanted.includes(n), vision: PROVIDERS[n].vision, calls: 0, ok: 0, errors: [],
  }]));
  const active = wanted.filter(configured);
  log(`\n═══ UI review ${runId} — ${base} (${driver}) ${DRY ? "— DRY RUN" : ""}`);
  log(`  pages ${pages.length} · journeys ${journeys.length} · providers ${DRY ? "none called (dry run)" : active.join(", ") || "no providers configured"}`);
  log(`  daily cap UI_REVIEW_MAX_CALLS=${MAX_CALLS}, used today ${callsToday()}\n`);

  const browser = await chromium.launch();
  const system = systemPrompt(rubric);
  const targets = [], providerReviews = [];

  async function review(target, text, images) {
    writeFileSync(join(promptsDir, `${target.id}.txt`), `===== SYSTEM =====\n${system}\n\n===== USER (text) =====\n${text}\n\n===== IMAGES (vision providers only) =====\n${images.map((f) => relative(runDir, f)).join("\n")}\n`);
    if (DRY) { target.notes.push("dry run: prompt written, no provider called"); return; }
    for (const name of active) {
      if (breaker[name]) { target.notes.push(`${name}: skipped (${breaker[name]})`); continue; }
      const before = callsToday();
      try {
        const { review: rv, raw } = await callProvider(name, system, text, images);
        writeFileSync(join(rawDir, `${target.id}.${name}.json`), JSON.stringify(raw, null, 2));
        providerReviews.push({ provider: name, target: target.id, ...rv });
        status[name].ok++;
        target.notes.push(`${name}: ${rv.findings.length} findings`);
        log(`    ${name}: ${rv.findings.length} findings`);
      } catch (e) {
        status[name].errors.push(`${target.id}: ${scrub(e.message).slice(0, 160)}`);
        target.notes.push(`${name}: ${scrub(e.message).slice(0, 160)}`);
        log(`    ${name}: FAILED — ${e.message.slice(0, 160)}`);
      }
      status[name].calls += callsToday() - before;
    }
  }

  try {
    for (const pg of pages) {
      log(`  page ${pg.id} (${pg.persona ?? "signed out"}) ${pg.path}`);
      const views = [];
      for (const width of WIDTHS) {
        const ctx = await browser.newContext({ viewport: { width, height: TILE_H[width] }, deviceScaleFactor: 1 });
        try {
          await ctx.addCookies(await cookiesFor(base, pg.persona ?? null));
          const page = await ctx.newPage();
          views.push(await captureView(page, `${base}${pg.path}`, shotsDir, pg.id, width));
        } catch (e) { log(`    ! ${width}px: ${String(e?.message ?? e).split("\n")[0]}`); }
        finally { await ctx.close(); }
      }
      const t = { kind: "page", id: pg.id, path: pg.path, persona: pg.persona ?? null, purpose: pg.purpose, notes: [],
        status: views.map((v) => `${v.width}px HTTP ${v.status}`).join(", "),
        shots: views.map((v) => v.shots.full), tileGroups: views.map((v) => [`${v.width}px`, v.shots.tiles]) };
      targets.push(t);
      const images = [...(views[0]?.shots.tiles ?? []).slice(0, 3), ...(views[1]?.shots.tiles ?? []).slice(0, 3)];
      const ordered = [views[0]?.shots.tiles[0], views[1]?.shots.tiles[0], ...images].filter(Boolean);
      await review(t, pageText(pg, views), [...new Set(ordered)]);
    }

    for (const j of journeys) {
      log(`  journey ${j.id} (${j.persona ?? "signed out"}) — ${j.steps.length} steps`);
      const ctx = await browser.newContext({ viewport: { width: 390, height: TILE_H[390] }, deviceScaleFactor: 1 });
      const steps = [];
      let persona = j.persona ?? null;
      try {
        await ctx.addCookies(await cookiesFor(base, persona));
        const page = await ctx.newPage();
        for (const [i, s] of j.steps.entries()) {
          const stem = `${j.id}-step${i + 1}`;
          if (s.persona !== undefined && s.persona !== persona) {
            persona = s.persona; await ctx.clearCookies(); await ctx.addCookies(await cookiesFor(base, persona));
          }
          let statusCode = null, actionTaken = null, skipped = null;
          if (s.path) {
            const res = await page.goto(`${base}${s.path}`, { waitUntil: "domcontentloaded", timeout: 120_000 }).catch((e) => { skipped = `navigation failed: ${String(e?.message ?? e).split("\n")[0]}`; return null; });
            statusCode = res?.status() ?? null;
            await settle(page);
          }
          const a = s.action;
          if (a && a.mutates && !has("--allow-mutations")) skipped = "mutating action skipped (pass --allow-mutations on a server you own)";
          else if (a) {
            try {
              if (a.fill) { await page.locator(a.fill).first().fill(String(a.value ?? ""), { timeout: 15_000 }); actionTaken = `filled ${a.fill} with "${a.value ?? ""}"`; }
              if (a.click) { await page.locator(a.click).first().click({ timeout: 15_000 }); actionTaken = `${actionTaken ? actionTaken + ", then " : ""}clicked ${a.click}`; }
              if (a.press) { await page.keyboard.press(a.press); actionTaken = `${actionTaken ? actionTaken + ", then " : ""}pressed ${a.press}`; }
              await settle(page);
            } catch (e) { skipped = `action failed: ${String(e?.message ?? e).split("\n")[0].slice(0, 120)}`; }
          }
          const view = await describeCurrent(page, shotsDir, stem, 390, { status: statusCode });
          steps.push({ note: s.note, path: s.path, actionTaken, skipped, view });
          log(`    step ${i + 1}: ${view.path} ${statusCode ?? ""}${skipped ? ` — ${skipped}` : ""}`);
        }
      } catch (e) { log(`    ! journey ${j.id}: ${String(e?.message ?? e).split("\n")[0]}`); }
      finally { await ctx.close(); }
      const t = { kind: "journey", id: j.id, goal: j.goal, persona: j.persona ?? null, purpose: j.goal, notes: steps.filter((s) => s.skipped).map((s) => `step "${s.note}": ${s.skipped}`),
        shots: steps.map((s) => s.view.shots.full), tileGroups: steps.map((s, i) => [`step ${i + 1} — ${s.note ?? s.path}`, s.view.shots.tiles]) };
      targets.push(t);
      const images = steps.map((s) => s.view.shots.tiles[0]).filter(Boolean);
      await review(t, journeyText(j, steps), images);
    }
  } finally {
    await browser.close();
  }

  visualPack(runDir, runId, rubric, targets);
  writeFileSync(join(runDir, "provider-reviews.json"), JSON.stringify(providerReviews, null, 2));
  const report = aggregate(runDir, {
    runId, base, driver, dryRun: DRY, createdAt: new Date().toISOString(), providers: status,
    targets: targets.map(({ tileGroups, ...t }) => (void tileGroups, t)),
    providerReviews,
  });
  log(`\n  report: ${relative(ROOT, join(runDir, "report.md"))}`);
  log(`  ${report.findings.length} findings · ${report.diff.new.length} new · ${report.decisionsAppended} appended to DECISIONS.md · ${DRY ? "dry run: no provider called" : `providers: ${active.join(", ") || "no providers configured"}`}`);
  log(`  visual pack: ${relative(ROOT, join(runDir, "visual-pack", "README.md"))}\n`);
}

main().catch((e) => { console.error(scrub(e?.stack ?? e)); process.exit(1); });
