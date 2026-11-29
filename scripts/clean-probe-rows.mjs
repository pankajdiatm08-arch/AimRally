#!/usr/bin/env node
/**
 * Remove rows created by exploratory probes, leaving the curated demo
 * dataset as it was found.
 *
 * ⚠️  EXPLORATORY TESTING THAT WRITES MUST CLEAN UP AFTER ITSELF. An
 *     earlier phase left a fixture renamed and its description wiped, and
 *     that only came to light by diffing against a backup. Probe rows are
 *     less harmful but they are still someone else's demo data: a stray
 *     "harbour quartz meadow" question in a screenshot is confusing.
 *
 * ⚠️  PROPER CSV PARSING. Bodies contain commas, so a naive split
 *     misaligns columns — the same mistake that nearly had me report the
 *     feature-flag file as corrupted.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const MARKERS = [
  "amber", "cobalt", "harbour", "lantern", "meadow", "quartz", "thistle", "walnut",
  "phase2", "edited by explore", "15-marker deserves",
];

function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const quote = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

const TABLES = ["session_questions", "session_chat_messages", "campaign_members"];

for (const table of TABLES) {
  const path = join(process.cwd(), "mock-data", `${table}.csv`);
  let text;
  try { text = readFileSync(path, "utf8"); } catch { continue; }

  const rows = parseCsv(text).filter((r) => r.length > 1 || (r[0] ?? "").length);
  if (rows.length < 2) { console.log(`${table}: nothing to do`); continue; }

  const header = rows[0];
  const kept = [header];
  let removed = 0;
  for (const r of rows.slice(1)) {
    const joined = r.join(" ").toLowerCase();
    if (MARKERS.some((m) => joined.includes(m.toLowerCase()))) { removed++; continue; }
    kept.push(r);
  }

  if (removed === 0) { console.log(`${table}: clean (${rows.length - 1} rows)`); continue; }

  // Written back with the same UTF-8-no-BOM encoding the app uses, so an
  // em-dash in an untouched row survives the rewrite.
  const out = kept.map((r) => r.map(quote).join(",")).join("\n") + "\n";
  writeFileSync(path, out, { encoding: "utf8" });
  console.log(`${table}: removed ${removed}, kept ${kept.length - 1}`);
}
