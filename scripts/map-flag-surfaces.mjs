#!/usr/bin/env node
/**
 * ===========================================================================
 *  WHICH FLAG GUARDS WHICH URL
 * ===========================================================================
 *  Built by reading the tree, not by hand. A hand-maintained map of 100+
 *  flags to 360+ surfaces is wrong within a week, and a persona/flag matrix
 *  built on a stale map tests the wrong doors and reports a clean sweep.
 *
 *  A surface is a `page.tsx` or `route.ts` under src/app. Its URL is the
 *  directory path with route groups `(x)` dropped and dynamic segments
 *  `[id]` left as placeholders for the caller to fill.
 *
 *  Emits JSON on stdout so probe-persona-flag-matrix.mjs can consume it.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const ROOT = "src/app";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  FIXTURES FOR THE ROUTES THAT WOULD OTHERWISE BE "BLIND"
 * ═══════════════════════════════════════════════════════════════════════
 *  A URL with an unfilled `[id]`/`[code]`/`[token]` cannot be requested —
 *  there is no id to put there. Every id below is one already seeded and
 *  already exercised by another script in this repo (harvested, never
 *  invented): session ids from `scripts/journey-ui.mjs` and
 *  `scripts/shoot-screens.mjs`, the campaign id from
 *  `scripts/probe-visual-liveness.mjs`, the cohort id from
 *  `scripts/diff-rls-impact.mjs`, and the institution id (Patna Prep
 *  Centre) from `mock-data/institutions.csv` directly — it is owned by
 *  Anita (`dual`), which keeps every fixture inside the matrix's default
 *  persona set instead of needing a fifth (`college`) added everywhere.
 *
 *  ⚠️  `/institutions/[id]/page.tsx` ALSO gates on `enableCohorts`, not just
 *      `enableLmsConnectors` — a hidden dependency this file cannot see
 *      (it is a second `isEnabled()` call in the same function, not a
 *      `parent_key` row). `enableCohorts` ships with all three audiences
 *      explicitly `false`, so testing `enableLmsConnectors` through THIS
 *      page needs `enableCohorts` opened too, same as a real parent would.
 *      `/institutions/[id]/integrations` has no such dependency and is the
 *      cleaner surface for this flag. This kind of hidden, code-level
 *      cross-flag dependency is not something this static scan finds in
 *      general — treat any "reached but identical" verdict as "no *parent*
 *      is suppressing it", not "nothing is".
 *
 *  Keyed on the URL exactly as `urlFor()` produces it — segment name
 *  included — because that is the only thing every caller of this module
 *  has in hand.
 *
 *  `persona` is who may LEGITIMATELY view the resolved URL: several of
 *  these 404/403 for the wrong persona, and a refusal from the wrong
 *  persona is not evidence a flag is off. The persona is the one the
 *  consuming probe should judge; other personas may still be requested
 *  (crash detection is unconditional) but a refusal from them proves
 *  nothing either way.
 *
 *  Deliberately absent, because there is no seeded row to view even with a
 *  correct id: `/exam/[token]` (assessment_share_links is empty in the
 *  mock), `/results/[code]` and `/api/skill-credentials/[code]/open-badge`
 *  (assessment_runs / skill_credentials are empty), `/research/manage/[id]`
 *  and `/api/research/[id]/export` (research_studies is empty). Inventing
 *  an id for any of these would not be a fixture, it would be a fabricated
 *  finding — see the ban on that in the task this script was written for.
 */
const SESSION_SCHEDULED = "11111111-1111-4111-8111-000000000009"; // scheduled, ₹1299 — Anita (dual) owns it, Ravi (learner) is enrolled
const SESSION_WITH_RECORDING = "11111111-1111-4111-8111-000000000008"; // the one session with a seeded row in session_recordings.csv; Ravi is a confirmed participant
const CAMPAIGN_GATHERING = "22222222-2222-4222-8222-000000000001";
const INSTITUTION_PATNA = "aaaa0037-aaaa-4aaa-8aaa-000000000001"; // Patna Prep Centre — owner_id is Anita (dual), per mock-data/institutions.csv
const COHORT_DURGAPUR = "bbbb0037-bbbb-4bbb-8bbb-000000000001";
const SERIES_ONE = "55555555-5555-4555-8555-000000000001";

const FIXTURES = {
  "/sessions/[id]": { id: SESSION_SCHEDULED, persona: "learner" },
  "/sessions/[id]/checkout": { id: SESSION_SCHEDULED, persona: "learner" },
  "/sessions/[id]/seats": { id: SESSION_SCHEDULED, persona: "learner" },
  "/sessions/[id]/immersive": { id: SESSION_SCHEDULED, persona: "learner" },
  "/sessions/[id]/live": { id: SESSION_SCHEDULED, persona: "learner" },
  "/sessions/[id]/live/realtimekit": { id: SESSION_SCHEDULED, persona: "learner" },
  "/sessions/[id]/manage": { id: SESSION_SCHEDULED, persona: "dual" },
  "/series/[id]/checkout": { id: SERIES_ONE, persona: "learner" },
  "/institutions/[id]": { id: INSTITUTION_PATNA, persona: "dual" },
  "/institutions/[id]/integrations": { id: INSTITUTION_PATNA, persona: "dual" },
  "/cohorts/[id]": { id: COHORT_DURGAPUR, persona: "dual" },
  "/cohorts/[id]/space": { id: COHORT_DURGAPUR, persona: "dual" },

  "/api/sessions/[id]/faq": { id: SESSION_SCHEDULED, persona: "anonymous" }, // deliberately readable signed out
  "/api/campaigns/[id]/faq": { id: CAMPAIGN_GATHERING, persona: "anonymous" },
  "/api/campaigns/[id]/waiting-room": { id: CAMPAIGN_GATHERING, persona: "learner" },
  "/api/sessions/[id]/live": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/live/recording": { id: SESSION_SCHEDULED, persona: "dual" },
  "/api/sessions/[id]/chat": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/visibility": { id: SESSION_SCHEDULED, persona: "dual" }, // POST-only — a GET probe cannot observe this one
  "/api/sessions/[id]/scratchpad": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/withdraw": { id: SESSION_SCHEDULED, persona: "dual" }, // POST-only
  "/api/sessions/[id]/replacement": { id: SESSION_SCHEDULED, persona: "dual" }, // POST/PUT-only
  "/api/sessions/[id]/reconfirm": { id: SESSION_SCHEDULED, persona: "dual" }, // POST-only
  "/api/sessions/[id]/co-mentors": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/chapters": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/immersive": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/pulse": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/questions": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/questions/prejoin": { id: SESSION_SCHEDULED, persona: "learner" }, // POST-only
  "/api/sessions/[id]/recording": { id: SESSION_WITH_RECORDING, persona: "learner" },
  "/api/sessions/[id]/recording/progress": { id: SESSION_WITH_RECORDING, persona: "learner" }, // POST-only
  "/api/sessions/[id]/recording/uploads": { id: SESSION_WITH_RECORDING, persona: "learner" }, // POST/DELETE-only
  "/api/sessions/[id]/webinar/polls": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/sessions/[id]/webinar/questions": { id: SESSION_SCHEDULED, persona: "learner" },
  "/api/institutions/[id]/refund-policy": { id: INSTITUTION_PATNA, persona: "dual" }, // GET is unguarded by design; flag gates PUT only
  "/api/institutions/[id]/integrations": { id: INSTITUTION_PATNA, persona: "dual" },
  "/api/institutions/[id]/integrations/test": { id: INSTITUTION_PATNA, persona: "dual" }, // POST-only
  "/api/institutions/[id]/integrations/export": { id: INSTITUTION_PATNA, persona: "dual" },
  "/api/cohorts/[id]/leaderboard": { id: COHORT_DURGAPUR, persona: "dual" },
  "/api/cohorts/[id]/space": { id: COHORT_DURGAPUR, persona: "dual" },
};

/** `isEnabled("x")`, `isEnabled('x')`, and the vertical variant. */
const FLAG_CALL = /\b(?:isEnabled|isVerticalEnabled)\s*\(\s*["']([A-Za-z0-9_]+)["']/g;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry === "page.tsx" || entry === "route.ts") out.push(full);
  }
  return out;
}

/** src/app/admin/(console)/flags/page.tsx -> /admin/flags */
function urlFor(file) {
  const rel = relative(ROOT, file).split(sep);
  rel.pop(); // page.tsx | route.ts
  const parts = rel.filter((p) => !(p.startsWith("(") && p.endsWith(")")));
  return "/" + parts.join("/");
}

const byFlag = new Map();
const surfaces = [];

for (const file of walk(ROOT)) {
  const src = readFileSync(file, "utf8");
  const flags = new Set();
  for (const m of src.matchAll(FLAG_CALL)) flags.add(m[1]);
  if (flags.size === 0) continue;

  const template = urlFor(file);
  const kind = file.endsWith("route.ts") ? "api" : "page";
  const templateIsDynamic = /\[[^\]]+\]/.test(template);
  const fixture = templateIsDynamic ? FIXTURES[template] : undefined;
  // A URL with an unfilled dynamic segment cannot be requested blind —
  // unless a fixture above names a real id to put there. Resolving here,
  // not in the consumer, so every caller of --json sees the same thing.
  const url = fixture ? template.replace(/\[[^\]]+\]/, fixture.id) : template;
  const dynamic = templateIsDynamic && !fixture;
  const persona = fixture?.persona;
  const entry = {
    url, kind, dynamic, file: relative(process.cwd(), file), flags: [...flags],
    ...(fixture ? { template, persona } : {}),
  };
  surfaces.push(entry);
  for (const f of flags) {
    if (!byFlag.has(f)) byFlag.set(f, []);
    byFlag.get(f).push({ url, kind, dynamic, ...(fixture ? { template, persona } : {}) });
  }
}

const flat = [...byFlag.entries()]
  .map(([flag, s]) => ({
    flag,
    total: s.length,
    // Only these can be probed — either always-static, or a dynamic route
    // this file resolved against a real seeded fixture above.
    probeable: s.filter((x) => !x.dynamic),
    // Of `probeable`, how many needed a fixture to get there. Reported
    // separately so "probeable" does not quietly come to mean "was always
    // fine" — most of these 36 were not.
    fixtured: s.filter((x) => !x.dynamic && x.template).length,
  }))
  .sort((a, b) => b.probeable.length - a.probeable.length || a.flag.localeCompare(b.flag));

if (process.argv.includes("--json")) {
  process.stdout.write(JSON.stringify({ surfaces, flags: flat }, null, 2));
} else {
  const probeableFlags = flat.filter((f) => f.probeable.length > 0);
  const fixturedFlags = flat.filter((f) => f.fixtured > 0);
  console.log(`\n${surfaces.length} surfaces read a flag; ${flat.length} distinct flags referenced`);
  console.log(`${probeableFlags.length} flags have at least one statically-addressable surface`);
  console.log(`  of which ${fixturedFlags.length} are only reachable because of a FIXTURES entry above\n`);
  for (const f of probeableFlags) {
    const staticUrls = f.probeable.map((x) => `${x.kind}:${x.url}${x.template ? " (fixtured)" : ""}`);
    console.log(`  ${f.flag.padEnd(38)} ${String(f.probeable.length).padStart(2)}/${f.total}  ${staticUrls.slice(0, 3).join("  ")}${staticUrls.length > 3 ? ` (+${staticUrls.length - 3})` : ""}`);
  }
  const blind = flat.filter((f) => f.probeable.length === 0);
  if (blind.length) {
    console.log(`\n  ${blind.length} flag(s) guard only dynamic routes - need a fixture id, not probeable blind:`);
    console.log("  " + blind.map((f) => f.flag).join(", ") + "\n");
  }
}
