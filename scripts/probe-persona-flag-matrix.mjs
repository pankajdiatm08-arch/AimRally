#!/usr/bin/env node
/**
 * ===========================================================================
 *  EVERY FLAG, ON AND OFF, AS EVERY PERSONA - AGAINST THE RUNNING APP
 * ===========================================================================
 *  Not a simulation. `test-v21-flags-on-off.mjs` and `test-v22-flags-on-off.mjs`
 *  model the behaviour in JavaScript and assert against the model, which
 *  proves the model self-consistent and nothing about the app. This drives
 *  real HTTP against a real server, as a real signed-in persona, with the
 *  flag genuinely toggled in the database.
 *
 *  For each flag with a statically-addressable surface (see
 *  map-flag-surfaces.mjs), for each state ON and OFF, for each persona:
 *
 *    1. PATCH /api/admin/flags as admin, then RE-READ /api/config to learn
 *       the RESOLVED value.
 *    2. Request every surface that flag guards.
 *    3. Judge.
 *
 *  What is asserted, and why each one:
 *
 *  [crash]     No surface may answer 5xx in either state. A flag being off is
 *              a designed condition, not an error path. This is the single
 *              highest-value assertion here - the null-body sweep found five
 *              500s the same way.
 *
 *  [leak]      With the flag OFF, a guarded API must refuse (FEATURE_DISABLED
 *              / 403 / 404) or return an empty payload. A 200 carrying data
 *              means the guard is decorative.
 *
 *  [fail-shut] With the flag OFF, an anonymous caller must not do better than
 *              a signed-in one. Catches a guard placed after an auth check
 *              that short-circuits.
 *
 *  ARE-YOU-SURE NOTES
 *
 *  !!  THE PATCH IS NOT THE TRUTH; /api/config IS. Since migration 164 a
 *      child flag under an OFF parent stores `enabled: true` and RESOLVES
 *      false. Asserting "I turned it on, so the feature must appear" would
 *      report a false failure on every child in the refund family. So the ON
 *      case is only judged when the resolved value is actually true, and the
 *      run reports how many ONs were suppressed by a parent instead of
 *      quietly skipping them.
 *
 *  !!  ORIGINAL STATE IS CAPTURED AND RESTORED PER FLAG, and the restore is
 *      VERIFIED. A probe that leaves 59 flags flipped has broken the dev
 *      environment for everything that runs after it. If any restore fails
 *      the run exits non-zero however clean the assertions were.
 *
 *  !!  FLAGS THAT WOULD LOCK OUT THE PROBE ITSELF ARE EXCLUDED. Turning
 *      `enableLowerEnvTestLab` or the login flags off mid-run can strand the
 *      admin session that is doing the toggling. They are listed in SELF_HARM
 *      with the reason, not silently dropped.
 *
 *  Usage:
 *    node scripts/probe-persona-flag-matrix.mjs [baseUrl] [--personas a,b]
 *                                               [--flags k1,k2] [--limit N]
 */
const args = process.argv.slice(2);
const flagOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const BASE = (args.find((a) => a.startsWith("http")) ?? process.env.BASE_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const PERSONAS = flagOf("personas", "anonymous,learner,dual,admin").split(",").map((s) => s.trim()).filter(Boolean);
const ONLY = flagOf("flags", "").split(",").map((s) => s.trim()).filter(Boolean);
const LIMIT = Number(flagOf("limit", "0")) || Infinity;

/**
 * Toggling these can strand the probe's own admin session or the sign-in
 * route it depends on. Excluded with the reason stated.
 */
const SELF_HARM = new Map([
  ["enableLowerEnvTestLab", "gates the persona sign-in the probe uses"],
  ["enableEmailPasswordLogin", "gates sign-in"],
  ["enablePhoneOtpLogin", "gates sign-in"],
  ["enableAnyEmailLogin", "gates sign-in"],
  ["enableGoogleLogin", "gates sign-in"],
  ["enableMicrosoftLogin", "gates sign-in"],
  ["enableAccountRecovery", "gates sign-in recovery"],
  ["enableIdleSessionTimeout", "can expire the probe's own session mid-run"],
]);

/* -- plumbing ------------------------------------------------------------ */

async function signIn(persona) {
  if (persona === "anonymous") return "";
  const res = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ as: persona }),
  });
  if (!res.ok) throw new Error(`mock-signin as "${persona}" answered ${res.status}. Is DB_DRIVER=mock and the server up?`);
  const cookie = (res.headers.getSetCookie?.() ?? []).join("; ");
  if (!cookie) throw new Error(`mock-signin as "${persona}" set no cookie`);
  return cookie;
}

async function resolvedFlags(cookie) {
  const res = await fetch(`${BASE}/api/config`, { headers: cookie ? { cookie } : {}, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  return { flags: body.data?.flags ?? {}, degraded: body.data?.degraded === true };
}

async function setFlag(adminCookie, key, enabled) {
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: adminCookie },
    body: JSON.stringify({ scope: "flag", key, enabled, reason: "persona/flag matrix probe" }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: body.ok === true, error: body.error?.code ?? null };
}

/** A refusal we are happy to see when a feature is switched off. */
const REFUSAL_CODES = new Set(["FEATURE_DISABLED", "NOT_FOUND", "FORBIDDEN", "UNAUTHENTICATED", "VALIDATION_FAILED", "RATE_LIMITED"]);

/**
 * !!  THE FIRST VERSION OF THIS FUNCTION REPORTED 30 DEFECTS THAT DID NOT
 *     EXIST, and the app was behaving better than the probe expected.
 *
 *     With a flag off, this codebase deliberately answers
 *
 *         ok({ enabled: false, cohorts: [] })
 *
 *     rather than 404 - the reason is written down in
 *     src/app/api/support/route.ts: "a contact page that vanishes leaves
 *     somebody with a problem and no route at all." That is a good
 *     convention, and it is CONSISTENT across /api/cohorts,
 *     /api/support and /api/referrals.
 *
 *     The old test asked "does any value look non-empty" and a boolean
 *     `false` is not empty, so `enabled: false` - the very marker that
 *     says the feature is off - was read as the feature being served.
 *
 *     Two rules now, in order:
 *       1. `enabled === false` IS the refusal. Nothing else matters.
 *       2. Otherwise judge COLLECTIONS only. Scalars are metadata
 *          (enabled, count, nextCursor); the content lives in arrays and
 *          objects, and if every one of those is empty then so is the
 *          payload.
 */
function payloadIsEmpty(data) {
  if (data == null) return true;
  if (Array.isArray(data)) return data.length === 0;
  if (typeof data !== "object") return false;

  // Rule 1: the explicit "feature is off" marker.
  if (data.enabled === false) return true;

  const collections = Object.values(data).filter(
    (v) => Array.isArray(v) || (v !== null && typeof v === "object"),
  );
  // Rule 2: no collections at all means there was nothing to serve.
  if (collections.length === 0) return true;
  return collections.every((v) =>
    Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0,
  );
}

/**
 * !!  A FLAG MAY GUARD ONLY ONE METHOD, AND THIS PROBE ONLY ISSUES GET.
 *
 *     `enableHandsOnWorkshops` gates POST /api/sessions for one
 *     `experienceType`; listing sessions is meant to stay open.
 *     `enableMentorProfileLinks` gates POST /api/mentor/links while GET
 *     deliberately still returns links the mentor already has. Judging a
 *     GET against a POST-only flag manufactures a finding.
 *
 *     So these pairs are recorded as `method-scoped` - reported, so the
 *     asymmetry stays visible and can be reviewed - and never counted as
 *     a leak.
 */
const METHOD_SCOPED = new Set([
  "enableHandsOnWorkshops|/api/sessions",
  "enableWebinars|/api/sessions",
  "enableMentorProfileLinks|/api/mentor/links",
]);

/*
 * !!  FIELD-SCOPED FLAGS: a sub-feature inside a payload another flag gates.
 *
 *     `/api/sessions/[id]/recording` is gated by `enableRecordings`; with it
 *     ON the recording is SUPPOSED to come back. `enablePlaybackResume` and
 *     `enableMultilingualSubtitles` only shape fields inside it. A "populated
 *     payload" verdict there is no verdict at all — so for these pairs the
 *     check is on the FIELD the sub-flag controls, and a field present with
 *     the flag OFF is still a real LEAK (it was, until 4 Oct 2026: the saved
 *     position and every caption track were served whatever the flags said).
 *     `check(data)` returns null when the field is withheld, or the reason.
 */
const FIELD_SCOPED = new Map([
  ["enablePlaybackResume|recording", (d) => (d?.recording?.progress == null ? null : "the saved playback position is served with resume OFF")],
  ["enableMultilingualSubtitles|recording", (d) => ((d?.recording?.captionTracks?.length ?? 0) <= 1 ? null : `${d.recording.captionTracks.length} caption tracks served with multilingual subtitles OFF`)],
]);
const fieldScopeOf = (key, url) => (/\/api\/sessions\/[^/]+\/recording$/.test(url) ? FIELD_SCOPED.get(`${key}|recording`) : undefined);

async function probe(surface, cookie) {
  const url = `${BASE}${surface.url}`;
  try {
    const res = await fetch(url, {
      headers: cookie ? { cookie, accept: surface.kind === "api" ? "application/json" : "text/html" } : {},
      redirect: "manual",
      cache: "no-store",
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* an HTML page, expected */ }
    return {
      status: res.status,
      code: json && typeof json === "object" && json !== null ? (json.error?.code ?? null) : null,
      okBody: json && typeof json === "object" && json !== null ? json.ok === true : null,
      empty: json && typeof json === "object" && json !== null ? payloadIsEmpty(json.data) : null,
      data: json && typeof json === "object" && json !== null ? json.data : null,
      bytes: text.length,
    };
  } catch (e) {
    return { status: 0, code: `TRANSPORT:${e?.code ?? e?.message ?? "unknown"}`, okBody: null, empty: null, bytes: 0 };
  }
}

/* -- run ----------------------------------------------------------------- */

const { flags: flagMap } = await import("node:child_process").then(async ({ execFileSync }) => {
  const out = execFileSync(process.execPath, ["scripts/map-flag-surfaces.mjs", "--json"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  return JSON.parse(out);
});

/**
 * ⚠️  THE AUDIENCE TRAP (CLAUDE.md). Turning a flag's master ON does not
 *     reach a learner if `learnerEnabled` is an explicit `false` — several
 *     of the 36 newly-fixtured flags ship exactly that way (`enablePoolFaq`,
 *     `enable360Sessions`, `enableLmsConnectors`, `enableWebinarPolls`,
 *     `enableWebinarQna`, and `enableCohorts` as the ANCESTOR the cohort-
 *     space family depends on). Opening only the flag under test is not
 *     enough when a `parent_key` ancestor is ALSO explicitly closed, so
 *     `openAudiencesFor` walks the chain — bounded at 10 levels, same as
 *     the resolver — records every explicit `false` it finds, and it is
 *     opened for exactly this flag's ON/OFF pass and closed again before
 *     the next one starts.
 *
 *     This does NOT find hidden, code-level cross-flag dependencies that
 *     are not expressed as `parent_key` — see the note on
 *     `enableLmsConnectors` and `/institutions/[id]` in
 *     map-flag-surfaces.mjs. A flag that still lands in "reached but
 *     identical" after this may have one of those, not nothing at all.
 */
async function getFlagRows(cookie) {
  const res = await fetch(`${BASE}/api/admin/flags`, { headers: { cookie }, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  const rows = new Map();
  for (const f of body.data?.flags ?? []) {
    rows.set(f.key, {
      learnerEnabled: f.learnerEnabled, mentorEnabled: f.mentorEnabled, anonymousEnabled: f.anonymousEnabled,
      parentKey: f.parentKey,
    });
  }
  return rows;
}

function ancestorChain(key, rows) {
  const chain = [];
  let cur = key;
  for (let i = 0; i < 10 && cur && !chain.includes(cur); i++) {
    chain.push(cur);
    cur = rows.get(cur)?.parentKey ?? null;
  }
  return chain;
}

const AUDIENCE_FIELD = { learner: "learnerEnabled", mentor: "mentorEnabled", anonymous: "anonymousEnabled" };

async function setAudience(adminCookie, key, audience, enabled, reason) {
  const res = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "content-type": "application/json", cookie: adminCookie },
    body: JSON.stringify({ audience, key, enabled, reason }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, ok: body.ok === true, error: body.error?.code ?? null };
}

async function openAudiencesFor(key, rows, adminCookie) {
  const opened = [];
  for (const chainKey of ancestorChain(key, rows)) {
    const row = rows.get(chainKey);
    if (!row) continue;
    for (const audience of ["learner", "mentor", "anonymous"]) {
      if (row[AUDIENCE_FIELD[audience]] === false) {
        const r = await setAudience(adminCookie, chainKey, audience, true, "persona/flag matrix probe - opening an explicit-false audience for the ON pass");
        if (r.ok) opened.push({ key: chainKey, audience });
      }
    }
  }
  return opened;
}

async function restoreAudiences(opened, adminCookie, restoreFailures) {
  for (const { key, audience } of opened) {
    const r = await setAudience(adminCookie, key, audience, false, "persona/flag matrix probe - restoring audience");
    if (!r.ok) restoreFailures.push({ flag: `${key} (${audience} audience, opened for a descendant's test)`, wanted: false, got: "unknown", error: r.error });
  }
}

/**
 * A coarse fingerprint of a response — status, byte length, error code and
 * the two derived judgments `probe()` already computes. Not a full body
 * diff, but cheap and honest: two responses with the same fingerprint in
 * both flag states are reported as "no observable difference", never
 * silently counted as coverage. See the categorisation this feeds below.
 */
const fingerprint = (r) => `${r.status}:${r.bytes}:${r.code}:${r.okBody}:${r.empty}`;

let candidates = flagMap.filter((f) => f.probeable.length > 0);
if (ONLY.length) candidates = candidates.filter((f) => ONLY.includes(f.flag));
const skipped = candidates.filter((f) => SELF_HARM.has(f.flag));
candidates = candidates.filter((f) => !SELF_HARM.has(f.flag)).slice(0, LIMIT);

console.log(`\n  base       ${BASE}`);
console.log(`  personas   ${PERSONAS.join(", ")}`);
console.log(`  flags      ${candidates.length} probeable`);
if (skipped.length) {
  console.log(`  excluded   ${skipped.length} that could strand the probe:`);
  for (const s of skipped) console.log(`               ${s.flag.padEnd(30)} ${SELF_HARM.get(s.flag)}`);
}

const cookies = new Map();
for (const p of PERSONAS) cookies.set(p, await signIn(p));
const adminCookie = cookies.get("admin") ?? (await signIn("admin"));

const before = await resolvedFlags(adminCookie);
if (before.degraded) {
  console.log("\n  !! /api/config reports degraded=true. Flags are failing closed, so every");
  console.log("     ON case below would be suppressed. Fix the config read before trusting this run.\n");
}
const flagRows = await getFlagRows(adminCookie);

const findings = [];
const restoreFailures = [];
let suppressedByParent = 0;
let requests = 0;
const started = Date.now();

// Categorised separately from `findings` on purpose — see the header note.
// A flag that never shows a difference between ON and OFF is not a defect
// (it may just be missing seed data for its surface), but it is also not
// evidence of coverage, and the two must not collapse into one number.
const covered = [];
const reachedIdentical = [];
const refusedBoth = [];
const audiencesOpened = [];

for (const [index, entry] of candidates.entries()) {
  const key = entry.flag;
  const original = before.flags[key];
  const surfaces = entry.probeable;

  process.stdout.write(`\n  [${index + 1}/${candidates.length}] ${key} (was ${original})`);

  // Open before the ON pass, so "master on" is not tested against a door
  // an explicit-false audience never opened. Closed again below, after
  // both states have been probed — see the header note on this function.
  const opened = await openAudiencesFor(key, flagRows, adminCookie);
  if (opened.length) {
    audiencesOpened.push({ flag: key, opened: opened.map((o) => `${o.key}.${o.audience}`) });
    process.stdout.write(` [opened ${opened.map((o) => `${o.key}.${o.audience}`).join(", ")}]`);
  }

  const diffMap = new Map(); // `${persona}|${surface.url}` -> { on, off }

  for (const state of [true, false]) {
    const applied = await setFlag(adminCookie, key, state);
    if (!applied.ok) {
      findings.push({ severity: "probe", flag: key, state, detail: `PATCH refused: ${applied.status} ${applied.error ?? ""}`.trim() });
      continue;
    }

    // The resolved value, per persona - NOT the value just written.
    const resolvedPerPersona = new Map();
    for (const p of PERSONAS) resolvedPerPersona.set(p, (await resolvedFlags(cookies.get(p))).flags[key]);
    requests += PERSONAS.length;

    if (state === true && resolvedPerPersona.get("admin") !== true) {
      suppressedByParent++;
      process.stdout.write(" [ON suppressed]");
    }

    const offResults = new Map();

    for (const p of PERSONAS) {
      const resolved = resolvedPerPersona.get(p);
      for (const surface of surfaces) {
        const r = await probe(surface, cookies.get(p));
        requests++;

        // [crash] - unconditional, both states, every persona.
        if (r.status >= 500) {
          findings.push({
            severity: "crash", flag: key, state, persona: p, surface: surface.url,
            detail: `${r.status} with the flag ${state ? "ON" : "OFF"}`,
          });
        }
        if (String(r.code ?? "").startsWith("TRANSPORT:")) {
          findings.push({ severity: "crash", flag: key, state, persona: p, surface: surface.url, detail: r.code });
        }

        // [leak] - OFF must not serve the feature.
        const fieldCheck = fieldScopeOf(key, surface.url);
        if (fieldCheck && state === false && resolved !== true && surface.kind === "api" && r.status === 200 && r.okBody === true) {
          const why = fieldCheck(r.data);
          if (why) findings.push({ severity: "leak", flag: key, state, persona: p, surface: surface.url, detail: why });
        } else if (state === false && resolved !== true && surface.kind === "api" && r.status === 200 && r.okBody === true && r.empty === false) {
          const scoped = METHOD_SCOPED.has(`${key}|${surface.url}`);
          findings.push({
            severity: scoped ? "method-scoped" : "leak",
            flag: key, state, persona: p, surface: surface.url,
            detail: scoped
              ? "GET is open by design; this flag guards the mutation only"
              : `200 with a populated payload while the flag resolves ${resolved}`,
          });
        }

        if (state === false) offResults.set(`${p}|${surface.url}`, r);

        const dKey = `${p}|${surface.url}`;
        const rec = diffMap.get(dKey) ?? {};
        rec[state ? "on" : "off"] = { fp: fingerprint(r), status: r.status };
        diffMap.set(dKey, rec);
      }
    }

    // [fail-shut] - anonymous must not outperform a signed-in learner.
    if (state === false && PERSONAS.includes("anonymous") && PERSONAS.includes("learner")) {
      for (const surface of surfaces) {
        const anon = offResults.get(`anonymous|${surface.url}`);
        const learner = offResults.get(`learner|${surface.url}`);
        if (!anon || !learner) continue;
        if (anon.status === 200 && anon.empty === false && learner.status !== 200) {
          findings.push({
            severity: "fail-shut", flag: key, state, persona: "anonymous", surface: surface.url,
            detail: `anonymous got 200 with data where learner got ${learner.status}`,
          });
        }
      }
    }
  }

  // Restore, and verify it took.
  if (typeof original === "boolean") {
    const restored = await setFlag(adminCookie, key, original);
    const after = (await resolvedFlags(adminCookie)).flags[key];
    if (!restored.ok || after !== original) {
      restoreFailures.push({ flag: key, wanted: original, got: after, error: restored.error });
    }
  } else {
    restoreFailures.push({ flag: key, wanted: "(absent from /api/config)", got: "left ON/OFF by this probe", error: null });
  }
  await restoreAudiences(opened, adminCookie, restoreFailures);

  // Categorise this flag: did ANY surface, for ANY persona, actually read
  // differently between ON and OFF? See `fingerprint` and the header note.
  // Three buckets, and a flag lands in exactly one — "success is an honest
  // number, not a big one".
  let anyDiff = false;
  let anyOk = false;
  const diffExamples = [];
  for (const [dKey, rec] of diffMap) {
    if (!rec.on || !rec.off) continue; // a PATCH refusal skipped this state entirely
    const onOk = rec.on.status >= 200 && rec.on.status < 300;
    const offOk = rec.off.status >= 200 && rec.off.status < 300;
    if (onOk || offOk) anyOk = true;
    if (rec.on.fp !== rec.off.fp) {
      anyDiff = true;
      diffExamples.push(dKey);
    }
  }
  if (anyDiff) covered.push({ flag: key, examples: diffExamples.slice(0, 3) });
  else if (anyOk) reachedIdentical.push({ flag: key });
  else refusedBoth.push({ flag: key });
}

/* -- report -------------------------------------------------------------- */

const seconds = ((Date.now() - started) / 1000).toFixed(0);
console.log(`\n\n  ${requests} requests in ${seconds}s\n`);

const bySeverity = new Map();
for (const f of findings) bySeverity.set(f.severity, [...(bySeverity.get(f.severity) ?? []), f]);

for (const severity of ["crash", "leak", "fail-shut", "method-scoped", "probe"]) {
  const list = bySeverity.get(severity) ?? [];
  if (list.length === 0) { console.log(`  PASS  ${severity.padEnd(13)} none`); continue; }
  // `method-scoped` does not fail the run, so it must not print as FAIL -
  // a line that says FAIL beside an exit code of 0 trains people to
  // ignore the word.
  const label = severity === "method-scoped" || severity === "probe" ? "note" : "FAIL";
  console.log(`  ${label}  ${severity.padEnd(13)} ${list.length}`);
  for (const f of list.slice(0, 25)) {
    console.log(`          ${f.flag} ${f.state ? "ON " : "OFF"} ${(f.persona ?? "-").padEnd(10)} ${(f.surface ?? "-").padEnd(42)} ${f.detail}`);
  }
  if (list.length > 25) console.log(`          ... and ${list.length - 25} more`);
}

/*
 * ═══════════════════════════════════════════════════════════════════════
 *  COVERAGE, HONESTLY — a 200/200 pair is not a pass. See the task note on
 *  "a check that cannot fail being reported as evidence": these three
 *  buckets exist so that never happens here.
 * ═══════════════════════════════════════════════════════════════════════
 */
console.log(`\n  coverage   ${covered.length} covered · ${reachedIdentical.length} reached-but-identical · ${refusedBoth.length} refused-in-both-states\n`);
if (covered.length) {
  console.log(`  COVERED (flipping the flag changed at least one response):`);
  for (const c of covered) console.log(`    ${c.flag.padEnd(38)} e.g. ${c.examples.join(", ")}`);
}
if (reachedIdentical.length) {
  console.log(`\n  REACHED BUT IDENTICAL (a real id, a 2xx in at least one state, same body either way — not coverage):`);
  for (const c of reachedIdentical) console.log(`    ${c.flag}`);
}
if (refusedBoth.length) {
  console.log(`\n  REFUSED IN BOTH STATES (non-2xx every time — likely the wrong persona, a missing dependency, or a method this probe cannot exercise; not coverage):`);
  for (const c of refusedBoth) console.log(`    ${c.flag}`);
}
if (audiencesOpened.length) {
  console.log(`\n  audiences opened for the ON pass, then restored (see restore log below for failures):`);
  for (const a of audiencesOpened) console.log(`    ${a.flag.padEnd(38)} ${a.opened.join(", ")}`);
}

if (suppressedByParent) {
  console.log(`\n  note  ${suppressedByParent} flag(s) stayed OFF when switched ON - a parent in the`);
  console.log("        hierarchy (164) is suppressing them. That is correct behaviour, so the");
  console.log("        ON case was not judged for those; it is not a silent skip.");
}

if (restoreFailures.length) {
  console.log(`\n  !! ${restoreFailures.length} FLAG(S) WERE NOT RESTORED - the dev environment is now altered:`);
  for (const r of restoreFailures) console.log(`       ${r.flag.padEnd(38)} wanted ${r.wanted}, got ${r.got}${r.error ? ` (${r.error})` : ""}`);
}

// `method-scoped` is informational: it records a GET/POST asymmetry worth
// reviewing, not a defect, so it must not fail the run.
const failed =
  findings.filter((f) => f.severity !== "probe" && f.severity !== "method-scoped").length > 0 ||
  restoreFailures.length > 0;
console.log("");
process.exit(failed ? 1 : 0);
