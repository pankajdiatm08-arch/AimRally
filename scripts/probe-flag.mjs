#!/usr/bin/env node
/**
 * What does the app resolve a flag to, for a given persona?
 *
 * ⚠️  ASK THE APP, DO NOT PARSE THE CSV. A naive comma split of
 *     `feature_flags.csv` misaligns every column after `description`,
 *     because descriptions contain commas inside quotes. That made the
 *     audience columns look like they held lifecycle values ("beta",
 *     "active") and very nearly got reported as corrupted data. The file is
 *     fine; the parser was mine.
 */
const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
const KEYS = process.argv.slice(3);
const PERSONAS = ["anonymous", "learner", "dual", "admin"];

for (const persona of PERSONAS) {
  let cookie = "";
  if (persona !== "anonymous") {
    const s = await fetch(`${BASE}/api/dev/mock-signin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ as: persona }),
    });
    cookie = (s.headers.getSetCookie?.() ?? []).join("; ");
  }
  const res = await fetch(`${BASE}/api/config`, { headers: cookie ? { cookie } : {} });
  const body = await res.json();
  const flags = body.data?.flags ?? {};
  console.log(`\n${persona}  (degraded=${body.data?.degraded})`);
  for (const k of KEYS) {
    console.log(`   ${k.padEnd(28)} ${flags[k]}`);
  }
}
