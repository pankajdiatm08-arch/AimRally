#!/usr/bin/env node
/**
 * Where does the running data disagree with the seed?
 *
 * `seed-demo.ts` / `store.ts` hold the INTENDED default for every flag.
 * `mock-data/feature_flags.csv` holds what this checkout is actually using.
 * Config tables are only topped up with NEW keys, so an existing row keeps
 * whatever it was first written with — meaning the two can drift apart and
 * only the CSV affects what you see on screen.
 *
 * ⚠️  PROPER CSV PARSING, NOT A COMMA SPLIT. Descriptions contain commas
 *     inside quotes. Splitting on "," misaligns every column after
 *     `description`, which made audience columns look like they held
 *     lifecycle values and nearly got reported as corrupted data.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

/** Minimal RFC4180-ish reader: quotes, escaped quotes, commas inside them. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const csvText = readFileSync(join(ROOT, "mock-data", "feature_flags.csv"), "utf8");
const rows = parseCsv(csvText);
const header = rows[0];
const iKey = header.indexOf("key");
const iEnabled = header.indexOf("enabled");
const iRollout = header.indexOf("rollout");

/** What the CSV actually says, resolved the way the app resolves it. */
const live = new Map();
for (const r of rows.slice(1)) {
  if (!r[iKey]) continue;
  const rawRollout = (r[iRollout] ?? "").trim();
  const enabled = (r[iEnabled] ?? "").trim() === "true";
  // Mirrors rolloutOf(): a blank rollout falls back to `enabled`.
  const rollout = ["none", "listed", "all"].includes(rawRollout)
    ? rawRollout
    : (enabled ? "all" : "none");
  live.set(r[iKey], { enabled, rollout, on: rollout === "all" });
}

/** What the seed intends. */
const store = readFileSync(join(ROOT, "src", "lib", "db", "mock", "store.ts"), "utf8");
const seed = new Map();
for (const m of store.matchAll(/\{\s*key:\s*"([^"]+)",\s*enabled:\s*(true|false)/g)) {
  seed.set(m[1], m[2] === "true");
}

const onlyInSeed = [], driftOn = [], driftOff = [];
for (const [key, intended] of seed) {
  const actual = live.get(key);
  if (!actual) { onlyInSeed.push(key); continue; }
  if (intended && !actual.on) driftOn.push(key);   // seed says on, data says off
  if (!intended && actual.on) driftOff.push(key);  // seed says off, data says on
}

console.log(`flags in seed: ${seed.size}   flags in your data: ${live.size}\n`);

console.log(`SEED SAYS ON, YOUR DATA SAYS OFF — ${driftOn.length}`);
console.log("  (a built feature you would never see)");
for (const k of driftOn) console.log(`   ${k}`);

console.log(`\nSEED SAYS OFF, YOUR DATA SAYS ON — ${driftOff.length}`);
console.log("  (switched on locally, whether or not that was intended)");
for (const k of driftOff) console.log(`   ${k}`);

if (onlyInSeed.length) {
  console.log(`\nIN SEED BUT NOT YET IN YOUR DATA — ${onlyInSeed.length}`);
  console.log("  (these DO get added on next start; top-up covers new keys)");
  for (const k of onlyInSeed) console.log(`   ${k}`);
}

console.log(`\nTo make your data match the seed exactly: npm run mock:reset`);
