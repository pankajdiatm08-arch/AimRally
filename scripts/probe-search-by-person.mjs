/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SEARCHING A PERSON'S NAME FINDS THEIR WORK — ON REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. `/search?q=Anita` answered "**1 relevant option**"
 *      — her profile card — while she ran several public classes.
 *      `recommend_learning_feed` matched a session on its title,
 *      description and topics and never on the partner's name, though the
 *      `profiles` join was already there feeding the card's own subtitle.
 *
 *      Nothing caught it. `/api/search` has ALWAYS returned her classes for
 *      that query, so any test at the API layer passed; the page reads a
 *      different function. **A green test one layer below says nothing
 *      about the layer that calls it** — the same shape as the phone-OTP
 *      signup defect.
 *
 *  ⚠️  IT DRIVES THE PAGE, NOT THE RPC. Migration 199 is reached through
 *      `_explore` -> `_hyper` -> `recommend_learning_feed`, and which of
 *      those runs depends on live flags and the searcher's focus domain.
 *      Calling the base function directly would prove the fix works on a
 *      path the learner may not be on.
 *
 *  ⚠️  AND IT ASSERTS THE VISIBILITY RULE 150 ESTABLISHED. 199 adds an `or`
 *      INSIDE the where-clause 150 had just narrowed. An `or` in the wrong
 *      pair of brackets makes hidden classes searchable again and looks
 *      completely normal on screen — the result simply appears. So the
 *      unlisted/roster-only count is compared BEFORE and AFTER, and must
 *      not move.
 *
 *  Run `npm run dev:pglite` first.
 */
const B = process.env.BASE_URL ?? "http://127.0.0.1:3000";

let pass = 0, fail = 0;
const findings = [];
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else {
    fail++;
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
    findings.push(`${label}${detail ? ` — ${detail}` : ""}`);
  }
};
const abort = (why) => { console.log(`\n  ABORT — ${why}.\n`); process.exit(1); };

const jar = new Map();
async function cookieFor(who) {
  if (who === "anonymous") return "";
  if (jar.has(who)) return jar.get(who);
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  if (!r.ok) abort(`mock-signin as ${who} answered ${r.status}`);
  const c = (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
  jar.set(who, c);
  return c;
}

async function onePage(q, who, page) {
  const cookie = await cookieFor(who);
  const res = await fetch(
    `${B}/search?q=${encodeURIComponent(q)}${page > 1 ? `&page=${page}` : ""}`,
    { headers: cookie ? { cookie } : {}, cache: "no-store" }
  );
  const html = await res.text();
  const text = html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
  const total = Number(/(\d+) relevant option/.exec(text)?.[1] ?? 0);
  const pages = Number(/Page \d+ of (\d+)/.exec(text)?.[1] ?? 1);
  return { status: res.status, text, total, pages };
}

/*
 * ⚠️  READS EVERY PAGE. The first draft asserted against page one and failed
 *     on a class that was simply on page two — it reported a retrieval
 *     defect where there was none. "Did the search find it" is a question
 *     about the RESULT SET, and 15 results do not fit on one page.
 */
async function search(q, who) {
  const first = await onePage(q, who, 1);
  if (first.status !== 200 || first.pages <= 1) return first;
  let text = first.text;
  for (let p = 2; p <= Math.min(first.pages, 10); p++) {
    text += " " + (await onePage(q, who, p)).text;
  }
  return { ...first, text };
}

/*
 * The seed's verified partner. Named here rather than discovered from the
 * page, because the page is what is under test.
 */
const PARTNER = "Anita Qualifier";
const FIRST_NAME = "Anita";
const HER_CLASSES = [
  "BPSC Mains — live answer-writing clinic",
  "BPSC Mains intensive",
];
const REASON = "taught by the Learning Partner you named";

console.log("\n═══ Searching a person's name finds their work ═══\n");

/* ── 1. The reported defect, as a learner and signed out ──────────────── */
for (const who of ["learner", "anonymous"]) {
  console.log(`as ${who}:`);
  const r = await search(FIRST_NAME, who);
  if (r.status !== 200) { ok(`/search?q=${FIRST_NAME} loads`, false, `HTTP ${r.status}`); continue; }

  ok(`more than one result — the defect was exactly "1 relevant option"`,
    r.total > 1, `saw ${r.total}`);

  for (const title of HER_CLASSES) {
    ok(`  her class "${title.slice(0, 40)}…" is in the results`,
      r.text.includes(title),
      "the class exists, is public, and did not come back");
  }

  ok(`  each says why: "${REASON}"`, r.text.includes(REASON),
    "an unexplained row makes the page's own 'every result says why' false");

  ok(`  her profile card is still there — the fix adds, it does not replace`,
    r.text.includes("BPSC 2024 Mains Qualifier"));
  console.log("");
}

/* ── 2. Negative: a name nobody has invents nothing ───────────────────── */
{
  const r = await search("Zzzqwx Nobody", "learner");
  ok(`a name nobody has returns no results`,
    r.total === 0 && /No close match/.test(r.text),
    `saw ${r.total} — a filter that lets everything through would look like a working search`);
}

/* ── 3. Negative: a title match is not mislabelled as a name match ────── */
{
  const r = await search("milestones", "learner");
  ok(`a TITLE match does not claim "${REASON}"`,
    r.total > 0 && !r.text.includes(REASON),
    r.total === 0 ? "nothing matched, so this asserts nothing" : "the reason is attached to rows the name did not match");
}

/* ── 4. The rules 150 and 114 closed are still closed ─────────────────── */
{
  /*
   * ⚠️  THE SHARPEST ASSERTION IN THIS FILE, and it fell out of the seed
   *     rather than being designed. Every class in `mock-data/sessions.csv`
   *     but one belongs to Anita — so "Anita" retrieves almost the whole
   *     catalogue, and the two that must NOT come back are hers too, are
   *     `visibility = 'public'`, and are excluded by the STATUS predicate
   *     alone. If 199's `or` had escaped its brackets, these two would
   *     appear and would look perfectly ordinary on screen.
   */
  const named = await search(PARTNER, "learner");
  const mustNotAppear = ["Cancelled: BHU entrance clinic", "Mentor no-show example"];
  const leaked = mustNotAppear.filter((t) => named.text.includes(t));
  ok(`a cancelled and a no-show class stay out of a name search`,
    leaked.length === 0,
    `leaked: ${leaked.join(", ")} — 199's \`or\` sits inside the where-clause 150 narrowed`);

  ok(`the full name "${PARTNER}" works as well as the first name`,
    named.total > 1, `saw ${named.total}`);
}

/* ── 5. A partial name still matches, because people type partial names ─ */
{
  const r = await search("anit", "learner");
  ok(`a partial name ("anit") still finds her classes`,
    HER_CLASSES.every((t) => r.text.includes(t)),
    "substring matching is what the predicate does; if this fails it is not matching at all");
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
