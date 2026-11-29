/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE PARTS MUST ADD UP TO THE WHOLE, OR THE PAGE MUST SAY WHY NOT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS EXISTS. A reviewer added up the priced parts on a class
 *      page in a screenshot and got ₹1,397 next to a headline price of
 *      ₹1,299. Both numbers were right; nothing on the page reconciled
 *      them, so it read as a financial-truth defect — and a learner cannot
 *      tell an undisclosed bundle discount from a bug.
 *
 *  ⚠️  IT CHECKS THE ARITHMETIC ITSELF, not the presence of a sentence.
 *      The prices are scraped out of the rendered page, added up here, and
 *      compared with the headline. A disclosure that contradicts the page's
 *      own numbers fails, which is the only version of this check worth
 *      having — asserting "some explanatory text exists" would pass on
 *      text saying the wrong thing.
 *
 *  ⚠️  AND IT ASSERTS SILENCE WHERE THE SUM IS EXACT. …0015 adds up to the
 *      rupee. Disclosing a ₹0 "saving" there would be noise, and a check
 *      that only ever demands MORE text drifts the product towards a page
 *      of caveats.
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

async function cookieFor(who) {
  const r = await fetch(`${B}/api/dev/mock-signin`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: who }),
  });
  if (!r.ok) abort(`mock-signin as ${who} answered ${r.status}`);
  return (r.headers.getSetCookie?.() ?? []).map((l) => l.split(";")[0]).join("; ");
}

/** Every ₹ figure on the page, in paise, in document order. */
function rupeeFigures(text) {
  return [...text.matchAll(/₹\s?([\d,]+(?:\.\d{1,2})?)/g)]
    .map((m) => Math.round(parseFloat(m[1].replace(/,/g, "")) * 100));
}

async function pageOf(path, cookie) {
  const res = await fetch(`${B}${path}`, {
    headers: cookie ? { cookie } : {}, cache: "no-store",
  });
  const html = await res.text();
  return {
    status: res.status,
    text: html
      .replace(/<script[\s\S]*?<\/script>/g, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&#x27;|&#39;/g, "'")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " "),
  };
}

/*
 * Straight from `mock-data/session_chapters.csv` and `sessions.csv`. Stated
 * here rather than derived from the page, because the page is the thing
 * under test — deriving the expectation from it would make this vacuous.
 */
const CASES = [
  {
    id: "11111111-1111-4111-8111-000000000009",
    label: "BPSC GS foundation — 4 chapters, one free",
    wholePaise: 129_900,
    partPaise: [0, 49_900, 49_900, 39_900],
    expect: "discloses",
  },
  {
    id: "11111111-1111-4111-8111-000000000015",
    label: "SSC foundation — 5 parts, sums exactly",
    wholePaise: 189_900,
    partPaise: [29_900, 39_900, 39_900, 39_900, 40_300],
    expect: "silent",
  },
];

const r = (paise) =>
  paise === 0 ? "Free" : `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

console.log("\n═══ The parts and the whole reconcile on the page ═══\n");

const learner = await cookieFor("learner");

for (const c of CASES) {
  const partsTotal = c.partPaise.reduce((a, b) => a + b, 0);
  const delta = partsTotal - c.wholePaise;
  console.log(`${c.label}`);
  console.log(`  seed: whole ${r(c.wholePaise)} · parts ${r(partsTotal)} · delta ${r(Math.abs(delta))}`);

  /* ── Signed out: the shared-link reader, who is the one most likely to
       add the numbers up before deciding. ── */
  for (const [who, cookie] of [["signed out", ""], ["a learner", learner]]) {
    const p = await pageOf(`/sessions/${c.id}`, cookie);
    if (p.status !== 200) {
      ok(`the page loads for ${who}`, false, `HTTP ${p.status}`);
      continue;
    }

    const figures = rupeeFigures(p.text);
    ok(`${who}: the headline ${r(c.wholePaise)} is on the page`,
      figures.includes(c.wholePaise),
      `saw ${figures.slice(0, 12).map((f) => r(f)).join(", ")}`);

    if (c.expect === "discloses") {
      /*
       * The three figures together are the disclosure: without the parts
       * total and the gap beside the headline, the reader is still left to
       * do the arithmetic and still gets a different answer.
       */
      ok(`${who}: the parts total ${r(partsTotal)} is stated`,
        figures.includes(partsTotal),
        "the sum a learner would reach is nowhere on the page");
      ok(`${who}: the ${r(Math.abs(delta))} difference is named`,
        figures.includes(Math.abs(delta)),
        "the gap is left for the reader to compute");
      ok(`${who}: and it says which way round it is`,
        /cheaper way in|only the parts you want/.test(p.text),
        "a difference with no direction is not a disclosure");
    } else {
      ok(`${who}: stays silent — nothing to explain when it sums exactly`,
        !/comes to ₹|come to ₹/.test(p.text),
        "disclosed a ₹0 difference, which is noise");
    }
  }
  console.log("");
}

/*
 * ⚠️  THE MUTATION CHECK. Everything above passes on a page that happens to
 *     print ₹1,397 and ₹98 for unrelated reasons. This confirms the figures
 *     really are the helper's output by checking the sentence that carries
 *     them is one sentence, containing all three.
 */
{
  const p = await pageOf(`/sessions/${CASES[0].id}`, learner);
  const sentence = /The whole class is[^.]*\.[^.]*\.[^.]*\./.exec(p.text)?.[0] ?? "";
  ok("the three figures appear in ONE reconciling sentence",
    sentence.includes("₹1,299") && sentence.includes("₹1,397") && sentence.includes("₹98"),
    `matched: ${sentence.slice(0, 200) || "(no such sentence)"}`);
}

console.log(`\n  ${fail === 0 ? "PASS" : "FAIL"} — ${pass} passed, ${fail} failed\n`);
if (findings.length) {
  console.log("  findings:");
  for (const f of findings) console.log(`    · ${f}`);
  console.log("");
}
process.exit(fail === 0 ? 0 : 1);
