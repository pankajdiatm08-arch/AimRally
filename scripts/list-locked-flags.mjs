#!/usr/bin/env node
/**
 * Which feature flags can an administrator NOT change, and why?
 *
 * The console disables every control for a flag whose `is_connected` is
 * false. That is deliberate — a switch with no workflow behind it is worse
 * than no switch, because flipping it implies something happened. But the
 * set is invisible unless you read the CSV, and a naive comma split
 * misaligns every column after `description`, which has commas in it.
 */
import { readFileSync } from "node:fs";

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

const rows = parseCsv(readFileSync("mock-data/feature_flags.csv", "utf8")).filter((r) => r.length > 1);
const header = rows[0];
const idx = (name) => header.indexOf(name);

const KEY = idx("key"), ENABLED = idx("enabled"), CONNECTED = idx("is_connected");
const RISK = idx("risk_level"), GUARD = idx("is_guardrail"), NOTE = idx("connection_note") >= 0 ? idx("connection_note") : idx("description");

console.log(`columns: ${header.join(", ")}\n`);

if (CONNECTED === -1) {
  console.log("no is_connected column in this file — the lock must come from elsewhere");
  process.exit(0);
}

const locked = rows.slice(1).filter((r) => String(r[CONNECTED]).toLowerCase() === "false");
const live = rows.slice(1).length - locked.length;

console.log(`${rows.length - 1} flags · ${live} an admin can change · ${locked.length} locked\n`);
console.log("LOCKED — the console disables every control for these:");
for (const r of locked) {
  console.log(`\n  ${r[KEY]}`);
  console.log(`    enabled=${r[ENABLED]}  risk=${r[RISK] ?? "?"}  guardrail=${r[GUARD] ?? "?"}`);
  const note = String(r[NOTE] ?? "").trim();
  if (note) console.log(`    ${note.slice(0, 200)}`);
}

const idle = rows.slice(1).find((r) => r[KEY] === "enableIdleSessionTimeout");
console.log(`\n\nenableIdleSessionTimeout: enabled=${idle?.[ENABLED]} is_connected=${idle?.[CONNECTED]}`);
