/**
 * Writes reports/recommendation-eval/results.json and a self-contained
 * index.html (no external CSS, fonts or scripts — it must open from a ZIP).
 * scripts/shoot-recommendation-eval.mjs screenshots `#summary` and every
 * `section.case` of the HTML, using each section's `data-shot` file name.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brand } from "@/config/brand";
import type { CaseOut, EvalReport, ItemOut, ModeOut, ModeSummary } from "./harness";

const esc = (s: unknown): string =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const f2 = (n: number | null | undefined): string => (n === null || n === undefined ? "–" : n.toFixed(2));
const ms = (n: number | null | undefined): string => (n === null || n === undefined ? "–" : `${n.toFixed(1)} ms`);
const rupees = (p: number | null): string => (p === null ? "" : p === 0 ? "Free" : `₹${(p / 100).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);

function verdictBadge(m: ModeOut | null): string {
  if (!m) return `<span class="v v-na">NA</span>`;
  const cls = m.verdict === "PASS" ? "v-pass" : m.verdict === "FAIL" ? "v-fail" : m.verdict === "PARTIAL" ? "v-partial" : "v-na";
  const text = m.verdict === "PASS" && m.byAbsence ? "PASS (by absence)" : m.verdict === "NA" ? "NOT APPLICABLE" : m.verdict;
  return `<span class="v ${cls}">${text}</span>`;
}

const LABEL_TEXT: Record<string, string> = { high: "highly relevant", rel: "relevant", irr: "irrelevant", mna: "MUST NOT APPEAR", unjudged: "unjudged" };

function itemRows(items: ItemOut[]): string {
  if (items.length === 0) return `<tr><td colspan="6" class="empty">No results returned.</td></tr>`;
  return items.map((it) => `
    <tr class="l-${it.label}">
      <td class="rk">${it.rank}</td>
      <td><div class="ttl">${esc(it.title)}</div><div class="sub">${esc(it.kind)} · <code>${esc(it.key)}</code>${it.subtitle && it.kind !== "session" ? ` · ${esc(it.subtitle)}` : ""}</div></td>
      <td class="meta">${esc([it.track, it.language, rupees(it.pricePaise)].filter(Boolean).join(" · "))}<div class="sub">${esc([it.state, it.when].filter(Boolean).join(" · "))}</div></td>
      <td class="num">${it.score === null ? "–" : esc(it.score)}</td>
      <td><span class="chip c-${it.label}">${LABEL_TEXT[it.label] ?? it.label}</span></td>
      <td class="why">${it.reasons.length === 0 ? `<span class="muted">no reason given</span>` : it.reasons.map((r) =>
        `<div class="rs ${r.ok === true ? "ok" : r.ok === false ? "bad" : "unk"}" title="${esc(r.why)}">${r.ok === true ? "✓" : r.ok === false ? "✗" : "?"} ${esc(r.text)}${r.ok === false ? `<div class="whyno">${esc(r.why)}</div>` : ""}</div>`).join("")}</td>
    </tr>`).join("");
}

function metricsTable(m: ModeOut): string {
  const x = m.metrics;
  const lat = m.latencyMs.length ? `${ms(Math.min(...m.latencyMs))}${m.latencyMs.length > 1 ? ` – ${ms(Math.max(...m.latencyMs))} (${m.latencyMs.length} calls)` : ""}` : "–";
  return `<table class="mt"><tr>
    <th>P@5</th><th>NDCG@10</th><th>Irrel.@5</th><th>Recall@10</th><th>Violations</th><th>Dupes (exact / same title)</th><th>Ties in top 5</th><th>Reasons ✓ / ✗ / ?</th><th>SQL latency</th></tr>
    <tr><td>${f2(x.p5)}</td><td>${f2(x.ndcg10)}</td><td>${f2(x.irrelevance5)}</td><td>${f2(x.recall10)}</td>
    <td class="${x.violations > 0 ? "bad" : ""}">${x.violations}${x.violationKeys.length ? `<div class="sub">${esc(x.violationKeys.join(", "))}</div>` : ""}</td>
    <td>${x.exactDuplicates} / ${x.sameTitleRepeats}</td><td>${x.tiesTop5}</td>
    <td>${x.fidelity.ok} / <span class="${x.fidelity.wrong ? "bad" : ""}">${x.fidelity.wrong}</span> / ${x.fidelity.unverifiable}</td><td>${lat}</td></tr></table>`;
}

function modeColumn(title: string, m: ModeOut | null): string {
  if (!m) return `<div class="mode"><h4>${title}</h4><p class="muted">Not run.</p></div>`;
  const flags = Object.entries(m.flags).map(([k, v]) => `<span class="flag ${v ? "on" : "off"}">${esc(k.replace(/^enable/, ""))} ${v ? "ON" : "off"}</span>`).join(" ");
  const extra = Object.entries(m.extra).filter(([k]) => !["watchScoreBefore", "watchScoreAfter", "watchDeep"].includes(k))
    .map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(typeof v === "object" ? JSON.stringify(v) : v)}</div>`).join("");
  const watch = m.watch?.length ? `<table class="mt watch"><tr><th>Watched item</th><th>Before (rank / score)</th><th>After (rank / score)</th></tr>${m.watch.map((w) =>
    `<tr><td><code>${esc(w.key)}</code></td><td>${w.before ? `${w.before.rank ?? "absent"} / ${w.before.score ?? "–"}` : "–"}</td><td>${w.after.rank ?? "absent"} / ${w.after.score ?? "–"}</td></tr>`).join("")}</table>
    <p class="note">Watched ranks come from a separate 30-row call, so items below the top 10 are still tracked.</p>` : "";
  const before = m.before ? `<details open><summary>Before the events — top ${m.before.items.length}</summary>
      <ol class="mini">${m.before.items.map((it) => `<li class="l-${it.label}"><span class="chip c-${it.label}">${LABEL_TEXT[it.label] ?? it.label}</span> ${esc(it.title)} <code>${esc(it.key)}</code> <span class="muted">${it.score ?? ""}</span></li>`).join("") || "<li>No results.</li>"}</ol></details>` : "";
  return `<div class="mode">
    <div class="modehead"><h4>${title}</h4>${verdictBadge(m)}</div>
    <p class="rat">${esc(m.rationale)}</p>
    <p class="path"><b>Path:</b> ${esc(m.path)}</p>
    <div class="flags">${flags}</div>
    ${m.error ? `<p class="bad"><b>Engine error:</b> ${esc(m.error)}</p>` : ""}
    ${metricsTable(m)}
    ${before}
    <table class="items"><colgroup><col class="c-rk"><col class="c-item"><col class="c-meta"><col class="c-score"><col class="c-gold"><col></colgroup>
      <tr><th>#</th><th>Item</th><th>Track · lang · price</th><th>Score</th><th>Gold</th><th>Why shown (✓ verified, ✗ false, ? no checkable claim)</th></tr>${itemRows(m.items)}</table>
    ${watch}
    ${extra ? `<div class="extra">${extra}</div>` : ""}
  </div>`;
}

function goldList(name: string, cls: string, xs: { key: string; title: string }[]): string {
  if (xs.length === 0) return "";
  const shown = xs.slice(0, 14);
  return `<div class="gold"><span class="chip c-${cls}">${name}</span> ${shown.map((x) => `<span class="gk" title="${esc(x.title)}">${esc(x.title)} <code>${esc(x.key)}</code></span>`).join(" ")}${xs.length > shown.length ? ` <span class="muted">+${xs.length - shown.length} more</span>` : ""}</div>`;
}

function caseSection(c: CaseOut): string {
  const input = [c.input.q !== null ? `query "${c.input.q}"` : null, c.input.vertical ? `track ${c.input.vertical}` : null, c.input.language ? `medium ${c.input.language}` : null].filter(Boolean).join(" · ");
  return `<section class="case" id="case-${c.id}" data-shot="${esc(c.shot)}">
    <p class="internal">Internal test evidence — not a product screen. Learners and partners never see this.</p>
    <div class="casehead">
      <h3><span class="cid">#${c.id}</span> ${esc(c.title)} ${c.mandatory ? `<span class="mand">owner-mandatory</span>` : ""}</h3>
      <div>Classic ${verdictBadge(c.modes.classic)} &nbsp; Hyper ${verdictBadge(c.modes.hyper)}</div>
    </div>
    <p class="scen">${esc(c.scenario)}</p>
    <div class="grid2">
      <div><b>Setup.</b> ${esc(c.setupText)}</div>
      <div><b>Who.</b> ${c.persona ? `${esc(c.persona.name)} <code>${esc(c.persona.key)}</code> — ${esc(c.persona.summary)}` : "—"}<br>
        <b>Surface.</b> ${esc(c.surface)}${input ? ` · ${esc(input)}` : c.surface === "auto" ? " · no query (automatic)" : ""}<br>
        <b>${c.surface === "mentorFeed" || c.surface === "demand" ? "What the engine credits this partner with" : "Field the engine resolves for this learner"}:</b> ${esc(c.focus || "—")}${c.focusHyper && c.focusHyper !== c.focus ? ` <span class="muted">(classic path)</span>; <b>hyper path:</b> ${esc(c.focusHyper)}` : ""}</div>
    </div>
    <p><b>Pass criterion (fixed before the run).</b> ${esc(c.criterion)}</p>
    ${c.na ? `<p class="na"><b>NOT APPLICABLE — what is missing:</b> ${esc(c.na)}</p>` : ""}
    <div class="golds"><b>Gold set (written before the run):</b>
      ${goldList("highly relevant", "high", c.gold.high)}${goldList("relevant", "rel", c.gold.rel)}${goldList("irrelevant", "irr", c.gold.irr)}${goldList("must not appear", "mna", c.gold.mna)}
      <div class="muted">Everything else: ${c.gold.rest === "irr" ? "irrelevant" : "unjudged"}. Private, unlisted and dormant-track items are must-not-appear in every case.</div>
    </div>
    <div class="modes">${modeColumn("CLASSIC — flags as shipped", c.modes.classic)}${modeColumn("HYPER — hyper-personal, tone and behaviour ON", c.modes.hyper)}</div>
  </section>`;
}

function summaryRows(s: ModeSummary): string[] {
  return [
    `${s.pass}${s.passByAbsence ? ` <span class="muted">(${s.passByAbsence} by absence)</span>` : ""}`, String(s.partial), String(s.fail), String(s.na),
    f2(s.meanP5), f2(s.meanNdcg10), f2(s.meanIrrelevance5), f2(s.meanRecall10),
    `${s.violations} <span class="muted">in ${s.casesWithViolations} cases</span>`,
    String(s.platformForbidden ?? "–"),
    `${s.fidelityOk} ✓ / ${s.fidelityWrong} ✗ / ${s.fidelityUnverifiable} ?`,
    `${ms(s.latencyP50)} / ${ms(s.latencyP95)} / ${ms(s.latencyMax)} <span class="muted">(${s.calls} calls)</span>`,
  ];
}

/** The owner's suggested go/no-go gates, judged on the numbers in this report. */
function gatesTable(r: EvalReport): string {
  const s = r.summary;
  const t = s.toneOff;
  const resolved = s.autoCoverage.filter((a) => !a.focus.startsWith("none"));
  const emptyResolved = resolved.filter((a) => a.rows === 0).length;
  type Col = { name: string; p5: number | null; ndcg: number | null; irr: number | null; viol: number | null; forb: number | null; falseR: number | null; empty: string };
  const cols: Col[] = [
    { name: "CLASSIC (as shipped)", p5: s.classic.meanP5, ndcg: s.classic.meanNdcg10, irr: s.classic.meanIrrelevance5,
      viol: s.classic.violations, forb: s.classic.platformForbidden, falseR: s.classic.fidelityWrong, empty: "n/a — no automatic recommendations at all" },
    { name: "HYPER (tone ON)", p5: s.hyper.meanP5, ndcg: s.hyper.meanNdcg10, irr: s.hyper.meanIrrelevance5,
      viol: s.hyper.violations, forb: s.hyper.platformForbidden, falseR: s.hyper.fidelityWrong, empty: `${emptyResolved} of ${resolved.length}` },
    { name: "HYPER cohort config (tone OFF)", p5: t.meanP5 ?? null, ndcg: t.meanNdcg10 ?? null, irr: t.meanIrrelevance5 ?? null,
      viol: t.violations ?? null, forb: null, falseR: t.falseReasonsAllCases ?? null, empty: `${emptyResolved} of ${resolved.length}` },
  ];
  const mark = (ok: boolean | null) => (ok === null ? "–" : ok ? `<span class="v v-pass">met</span>` : `<span class="v v-fail">not met</span>`);
  const row = (label: string, f: (c: Col) => string) => `<tr><td>${label}</td>${cols.map((c) => `<td>${f(c)}</td>`).join("")}</tr>`;
  return `<table><tr><th>Owner's gate</th>${cols.map((c) => `<th>${esc(c.name)}</th>`).join("")}</tr>
    ${row("mean P@5 ≥ 0.75", (c) => `${f2(c.p5)} ${mark(c.p5 === null ? null : c.p5 >= 0.75)}`)}
    ${row("mean NDCG@10 ≥ 0.70", (c) => `${f2(c.ndcg)} ${mark(c.ndcg === null ? null : c.ndcg >= 0.7)}`)}
    ${row("mean irrelevant share of top 5 ≤ 0.15", (c) => `${f2(c.irr)} ${mark(c.irr === null ? null : c.irr <= 0.15)}`)}
    ${row("case must-not-appear shown = 0", (c) => `${c.viol ?? "–"} ${mark(c.viol === null ? null : c.viol === 0)}`)}
    ${row("platform-forbidden shown = 0", (c) => (c.forb === null ? "see HYPER" : `${c.forb} ${mark(c.forb === 0)}`))}
    ${row("false explanations = 0", (c) => `${c.falseR ?? "–"} ${mark(c.falseR === null ? null : c.falseR === 0)}`)}
    ${row("empty automatic feed for a recognised field ≈ 0", (c) => esc(c.empty))}
  </table>`;
}

export function renderHtml(r: EvalReport): string {
  const s = r.summary;
  const heads = ["PASS", "PARTIAL", "FAIL", "NOT APPLICABLE", "mean P@5", "mean NDCG@10", "mean Irrel.@5", "mean Recall@10",
    "case must-not-appear shown (violations)", "of which platform-forbidden", "reasons true / false / unverifiable", "SQL latency p50 / p95 / max"];
  const cr = summaryRows(s.classic);
  const hr = summaryRows(s.hyper);
  const index = r.cases.map((c) => `<tr>
      <td>${c.id}</td><td><a href="#case-${c.id}">${esc(c.title)}</a>${c.mandatory ? ` <span class="mand">mandatory</span>` : ""}</td><td>${esc(c.surface)}</td>
      <td>${verdictBadge(c.modes.classic)}</td><td>${verdictBadge(c.modes.hyper)}</td>
      <td>${f2(c.modes.classic?.metrics.p5)} / ${f2(c.modes.hyper?.metrics.p5)}</td>
      <td>${f2(c.modes.classic?.metrics.ndcg10)} / ${f2(c.modes.hyper?.metrics.ndcg10)}</td>
      <td>${c.modes.classic?.metrics.violations ?? "–"} / ${c.modes.hyper?.metrics.violations ?? "–"}</td></tr>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${esc(brand.name)} — recommendation evaluation (classic vs hyper-personal)</title>
<style>
  *{box-sizing:border-box} body{font:13px/1.45 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0f172a;margin:0;background:#f8fafc}
  main{max-width:1440px;margin:0 auto;padding:20px 24px}
  h1{font-size:22px;margin:0 0 4px} h2{font-size:17px;margin:22px 0 8px} h3{font-size:16px;margin:0} h4{font-size:13px;margin:0}
  code{font:11px ui-monospace,Consolas,monospace;background:#eef2f7;padding:0 3px;border-radius:3px}
  table{border-collapse:collapse;width:100%;background:#fff} th,td{border:1px solid #e2e8f0;padding:4px 6px;vertical-align:top;text-align:left}
  th{background:#f1f5f9;font-weight:600;font-size:12px}
  .muted{color:#64748b} .bad{color:#b91c1c;font-weight:600} .note{font-size:11px;color:#64748b;margin:4px 0}
  .v{display:inline-block;padding:2px 8px;border-radius:999px;font-weight:700;font-size:12px}
  .v-pass{background:#dcfce7;color:#166534} .v-fail{background:#fee2e2;color:#991b1b} .v-partial{background:#fef3c7;color:#92400e} .v-na{background:#e2e8f0;color:#334155}
  .chip{display:inline-block;padding:1px 6px;border-radius:4px;font-size:11px;font-weight:600;white-space:nowrap}
  .c-high{background:#16a34a;color:#fff} .c-rel{background:#bbf7d0;color:#14532d} .c-irr{background:#fde68a;color:#78350f} .c-mna{background:#dc2626;color:#fff} .c-unjudged{background:#e2e8f0;color:#334155}
  tr.l-high td{background:#f0fdf4} tr.l-rel td{background:#f7fef9} tr.l-irr td{background:#fffbeb} tr.l-mna td{background:#fef2f2} tr.l-unjudged td{background:#fff}
  .summary{background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:16px 18px}
  .case{background:#fff;border:1px solid #cbd5e1;border-radius:8px;padding:14px 16px;margin:18px 0}
  .casehead{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #e2e8f0;padding-bottom:8px;margin-bottom:8px}
  .cid{color:#475569} .mand{background:#1e3a8a;color:#fff;font-size:11px;padding:1px 6px;border-radius:4px;vertical-align:middle}
  .scen{font-size:14px;margin:4px 0 8px} .grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:6px}
  .na{background:#f1f5f9;border-left:4px solid #64748b;padding:6px 10px}
  .golds{background:#f8fafc;border:1px dashed #cbd5e1;padding:6px 10px;margin:6px 0 10px} .gold{margin:3px 0} .gk{display:inline-block;margin:1px 6px 1px 0}
  .modes{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  .mode{border:1px solid #e2e8f0;border-radius:6px;padding:10px;min-width:0;overflow:hidden}
  .mode table{table-layout:fixed} .mode td,.mode th{overflow-wrap:anywhere}
  .items col.c-rk{width:32px} .items col.c-item{width:26%} .items col.c-meta{width:19%} .items col.c-score{width:46px} .items col.c-gold{width:118px}
  .modehead{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px}
  .rat{font-weight:600;margin:4px 0} .path{font-size:12px;color:#334155;margin:4px 0}
  .flags{margin:4px 0 6px} .flag{display:inline-block;font-size:10px;padding:0 5px;border-radius:3px;margin:1px} .flag.on{background:#dbeafe;color:#1e40af} .flag.off{background:#f1f5f9;color:#64748b}
  .mt{margin:6px 0;font-size:12px} .items{margin-top:6px;font-size:12px} .items td.rk{width:22px;text-align:right;font-weight:700}
  .ttl{font-weight:600} .sub{font-size:11px;color:#64748b} .num{text-align:right}
  .why{min-width:200px} .rs{font-size:11px} .rs.ok{color:#166534} .rs.bad{color:#b91c1c;font-weight:600} .rs.unk{color:#64748b} .whyno{font-weight:400;color:#7f1d1d;margin-left:12px}
  .empty{text-align:center;color:#64748b;padding:14px} .extra{font-size:11px;background:#f8fafc;padding:6px;margin-top:6px;word-break:break-word}
  ol.mini{margin:4px 0 6px 18px;padding:0;font-size:11px} details summary{cursor:pointer;font-size:12px;font-weight:600}
  .facts li{margin:3px 0} .k{font-size:12px}
  .internal{margin:0 0 8px;padding:4px 10px;border:1px dashed #94a3b8;border-radius:6px;background:#f1f5f9;color:#334155;font-size:11px;font-weight:600;letter-spacing:.02em}
</style></head><body><main>
<section id="summary" class="summary">
  <!--
    The owner saw a case screenshot and read it as a product screen that
    "exposes internal know-how" (3 Oct 2026). It is an offline evaluation
    report, opened from disk and never served by the app (Next serves only
    public/), but nothing on it said so. Every section now does.
  -->
  <p class="internal">Internal test report — not part of the product. Generated offline by the evaluation harness; never served to learners or partners.</p>
  <h1>Recommendation engine evaluation — CLASSIC vs HYPER-PERSONAL${r.environment.label ? ` <span class="mand">${esc(String(r.environment.label).toUpperCase())}</span>` : ""}</h1>
  <p class="muted">${esc(brand.name)} · generated ${esc(r.generatedAt)} · ${esc(r.environment.database)} via ${esc(r.environment.driver)} · ${esc(r.environment.migrationsApplied)} migrations applied (last: ${esc(r.environment.lastMigration)}) ·
  catalogue: ${r.catalogue.classes} classes, ${r.catalogue.pools} pools, ${r.catalogue.partners} partners, ${r.catalogue.personas} personas + ${r.catalogue.fillerLearners} filler learners.</p>
  <h2>Verdicts and aggregate accuracy</h2>
  <table><tr><th>Mode</th>${heads.map((h) => `<th>${h}</th>`).join("")}</tr>
    <tr><td><b>CLASSIC</b> (as shipped)</td>${cr.map((x) => `<td>${x}</td>`).join("")}</tr>
    <tr><td><b>HYPER</b></td>${hr.map((x) => `<td>${x}</td>`).join("")}</tr></table>
  <p class="note">Means are over the ${s.comparableCases.length} cases measured in BOTH modes with a defined metric (cases ${s.comparableCases.join(", ")}). P@5 counts only highly-relevant/relevant items; empty slots count as misses.
  <b>Two "forbidden" counts, defined explicitly:</b> <i>case must-not-appear shown</i> counts every item a case's gold set forbids (wrong field, the class you already attended, your own class, a dismissed item, sold-out in the top 3 …) in the top 10 of a graded case;
  <i>platform-forbidden</i> is the subset that may never be shown to anybody — private, unlisted or dormant-track items. Across every engine call including the not-applicable cases' illustrative runs, platform-forbidden items shown: classic ${s.globalViolations.classic}, hyper ${s.globalViolations.hyper}.
  PII found in any output: ${s.piiLeaks.length === 0 ? "none" : esc(s.piiLeaks.join(", "))}.</p>
  <h2>The owner's gates</h2>
  ${gatesTable(r)}
  <p class="note">The cohort column is HYPER with only the intent-tone sub-flag off (hyper-personal and behaviour on), re-run on the same cases: tone-off rows where tone applies (search, automatic), HYPER rows on partner surfaces. Means over the same ${s.comparableCases.length} cases.</p>
  ${(() => {
    const rank: Record<string, number> = { FAIL: 0, PARTIAL: 1, PASS: 2 };
    const both = r.cases.filter((c) => c.modes.classic && c.modes.hyper && c.modes.classic.verdict !== "NA" && c.modes.hyper.verdict !== "NA");
    const diff = (c: CaseOut) => (rank[c.modes.hyper?.verdict ?? "FAIL"] ?? 0) - (rank[c.modes.classic?.verdict ?? "FAIL"] ?? 0);
    const better = both.filter((c) => diff(c) > 0);
    const worse = both.filter((c) => diff(c) < 0);
    const list = (xs: CaseOut[]) => xs.map((c) => `<a href="#case-${c.id}">#${c.id}</a>`).join(", ") || "none";
    return `<p class="k"><b>Where the modes differ</b> (${both.length} cases graded in both): HYPER better in ${better.length} (${list(better)}); HYPER worse in ${worse.length} (${list(worse)}); same verdict in ${both.length - better.length - worse.length}.</p>`;
  })()}
  <p class="k"><b>HYPER with only the intent-tone sub-flag OFF</b> (hyper-personal and behaviour still ON), re-run on the ${s.toneOff.cases} graded search / automatic cases:
    identical ranking in ${s.toneOff.identicalRanking} of ${s.toneOff.cases}; false reasons ${s.toneOff.falseReasonsToneOn} with tone ON → ${s.toneOff.falseReasonsToneOff} with tone OFF.</p>
  <p class="k"><b>HYPER automatic-feed coverage</b> (base state, no case setup) — cards returned per learner persona:
    ${s.autoCoverage.map((a) => `<span class="gk">${esc(a.name)}: <b class="${a.rows === 0 ? "bad" : ""}">${a.rows < 0 ? "error" : a.rows}</b> <span class="muted">(${esc(a.focus.startsWith("none") ? "no field resolved" : a.focus.split(" · ")[0] ?? "")})</span></span>`).join(" · ")}.
    ${s.autoCoverage.filter((a) => a.rows === 0).length} of ${s.autoCoverage.length} get an empty automatic feed. CLASSIC returns no automatic recommendations for anyone.</p>
  <h2>Owner-mandatory cases</h2>
  <table><tr><th>#</th><th>Case</th><th>Classic</th><th>Hyper</th></tr>${s.mandatory.map((m) => {
    const c = r.cases.find((x) => x.id === m.id);
    return `<tr><td>${m.id}</td><td><a href="#case-${m.id}">${esc(m.title)}</a></td><td>${verdictBadge(c?.modes.classic ?? null)}</td><td>${verdictBadge(c?.modes.hyper ?? null)}</td></tr>`;
  }).join("")}</table>
  <h2>How this was measured</h2>
  <ul class="k">
    <li><b>Real Postgres.</b> Every number comes from calling the existing SQL ranking functions inside PGlite with all migrations applied and RLS on; personas act through <code>request.jwt.claims</code> and <code>set local role authenticated</code>. Feature flags are set in the database and their resolution for each persona is shown on every case.</li>
    <li><b>CLASSIC</b> = flags as shipped (smart recommendations, diversity and strict domain ON; hyper-personal, intent tone and behaviour signals at rollout <code>none</code>). <b>HYPER</b> = the same plus those three at rollout <code>all</code> with the learner audience explicitly ON. Routing mirrors <code>src/lib/recommendations/service.ts</code>: explicit search → <code>recommend_learning_feed_explore</code>; automatic → <code>_strict</code> in HYPER, and in CLASSIC the service returns nothing, so Discover's unranked browse is shown.</li>
    <li><b>Gold sets and pass criteria were written before the first run</b> and are not tuned to output. Gains: highly relevant 3, relevant 1. Unlisted items are irrelevant unless a case says "unjudged". Sold-out, completed and expired items are demoted to irrelevant (they cannot be joined); a class taught outside its teacher's verified field is too.</li>
    <li><b>Metrics.</b> P@5; NDCG@10 (exponential gain, ideal from the gold set); Irrelevance@5 = share of shown top-5 that is irrelevant or forbidden; Recall@10 = relevant found ÷ min(10, relevant that exist); violations = must-not-appear items shown; duplicates; ties decided by alphabetical tiebreak; explanation fidelity = each reason string checked against stored facts (✓ true, ✗ false, ? nothing checkable). Latency is the server-side time of the SQL call in in-process PGlite (WASM, one connection) — indicative, not production.</li>
    <li><b>Verdicts.</b> PASS / PARTIAL / FAIL by the stated criterion; NOT APPLICABLE when the capability does not exist (the case says what is missing). "PASS (by absence)" means satisfied only because there is no external dependency at all — stated plainly on each such case.</li>
    <li><b>Fixture controls.</b> Technology and GATE tracks are enabled for this run; gym stays dormant. The partner commitment limit and the stats roll-up triggers are disabled during seeding so the fixture's ratings and class counts stand (the ranking reads the stored stats either way). Everything is rolled back at the end.</li>
  </ul>
  <h2>Exactly which code was measured</h2>
  <p class="k">The function bodies come from the migration that last (re)defines each one, read from the same files the database applied. The newest applied migration, <code>${esc(r.environment.lastMigration)}</code>, redefines
  <b>${r.provenance.filter((p) => p.definedIn === r.environment.lastMigration).length}</b> of these ${r.provenance.length} functions.</p>
  <table class="k"><tr><th>Function</th><th>Last defined in</th><th>Function</th><th>Last defined in</th></tr>${
    Array.from({ length: Math.ceil(r.provenance.length / 2) }, (_, i) => {
      const a = r.provenance[i * 2];
      const b = r.provenance[i * 2 + 1];
      return `<tr><td><code>${esc(a?.fn)}</code></td><td>${esc(a?.definedIn)}</td><td><code>${esc(b?.fn ?? "")}</code></td><td>${esc(b?.definedIn ?? "")}</td></tr>`;
    }).join("")}</table>
  ${r.changes230.length ? `<h2>What migration 230 changed (HYPER path only)</h2>
  <ol class="facts k">${r.changes230.map((f) => `<li>${esc(f.change)} <span class="muted">[${esc(f.source)}]</span></li>`).join("")}</ol>
  <p class="note">The "engine facts" further down describe the engine BEFORE 230. Facts 3–10 still describe the CLASSIC path; in the HYPER path they are superseded by the list above.</p>` : ""}
  ${r.changes231?.length ? `<h2>What migration 231 changed (HYPER path, plus two owner-approved CLASSIC truth fixes)</h2>
  <ol class="facts k">${r.changes231.map((f) => `<li>${esc(f.change)} <span class="muted">[${esc(f.source)}]</span></li>`).join("")}</ol>
  <p class="note">The two CLASSIC items are the only classic changes: each is an anchored edit of the live function body, asserted in-chain to be the old body plus exactly that edit. The comparison document proves the classic results moved only by the removed dormant-track partner and by reason text.</p>` : ""}
  <h2>Harness corrections made after the first run</h2>
  <ul class="k">${r.corrections.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
  <h2>Engine facts read from the SQL source</h2>
  <ol class="facts k">${r.engineFacts.map((f) => `<li>${esc(f.fact)} <span class="muted">[${esc(f.source)}]</span></li>`).join("")}</ol>
  <h2>All 60 cases</h2>
  <table><tr><th>#</th><th>Case</th><th>Surface</th><th>Classic</th><th>Hyper</th><th>P@5 c / h</th><th>NDCG@10 c / h</th><th>Violations c / h</th></tr>${index}</table>
</section>
${r.cases.map(caseSection).join("\n")}
</main></body></html>`;
}

export function writeReport(r: EvalReport, dir = join(process.cwd(), "reports", "recommendation-eval")): { json: string; html: string } {
  mkdirSync(dir, { recursive: true });
  const json = join(dir, "results.json");
  const html = join(dir, "index.html");
  writeFileSync(json, JSON.stringify(r, null, 2), "utf8");
  writeFileSync(html, renderHtml(r), "utf8");
  return { json, html };
}
