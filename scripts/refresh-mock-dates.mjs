#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RE-BASE THE DEMO DATES ONTO TODAY
 * ═══════════════════════════════════════════════════════════════════════
 *  ⚠️  THE SEEDED DATASET EXPIRES, SILENTLY, AND TAKES THE WHOLE APP WITH
 *      IT.
 *
 *      `seed-demo.ts` defines session times RELATIVELY and correctly —
 *      `iso(3 * DAY)`, `iso(-20 * 60_000)` for the live one, and so on. But
 *      those get computed ONCE, persisted to mock-data/sessions.csv, and
 *      the CSV then becomes the source of truth. Every later run reads the
 *      frozen absolute strings.
 *
 *      Three weeks after the CSV was written, all ten seeded sessions had
 *      drifted into the past. Measured, not guessed: 10 sessions, 0 in the
 *      future, 0 joinable. So:
 *
 *        · seat booking answers SESSION_CLOSED for every class
 *        · /discover has no inventory anybody can act on
 *        · the "live room" session is a week stale, so no live screen
 *          renders
 *        · the demo personas show a product with nothing to join
 *
 *      Nothing fails loudly. The app just quietly becomes a catalogue of
 *      expired classes, and every screen that needs an upcoming session
 *      goes untested because it cannot be reached.
 *
 *  WHAT THIS DOES: shifts every timestamp on the seeded sessions forward
 *  by one delta, so the SHAPE of the dataset is preserved exactly — the
 *  completed one stays completed-in-the-past, the live one is live again,
 *  the upcoming ones are upcoming.
 *
 *  ⚠️  THE ANCHOR IS THE LIVE SESSION, NOT "now minus something". The live
 *      fixture is defined as 20 minutes after T0, so recovering T0 from it
 *      gives the exact delta the rest of the set was built around. Shifting
 *      by a guess would move sessions relative to each other and quietly
 *      break the fixtures that depend on their ORDER.
 *
 *  Hand edits survive: only date columns move, and only on rows this
 *  actually recognises.
 *
 *  Run: npm run mock:refresh
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const DIR = join(process.cwd(), "mock-data");

/** The live fixture, defined in seed-demo.ts as T0 + 20 minutes. */
const LIVE_SESSION_ID = "11111111-1111-4111-8111-000000000007";
const LIVE_OFFSET_MS = -20 * 60_000;

/** Every column across these files that holds a moment in time. */
const DATE_COLUMNS = new Set([
  "scheduled_at", "completed_at", "cancelled_at", "mentor_joined_at",
  "created_at", "updated_at", "enrolled_at", "joined_at",
  "offered_at", "offer_expires_at", "responded_at", "opens_at", "closes_at",
  "requested_at", "decided_at", "issued_at", "released_at", "paid_at",
  "processed_at", "due_at", "confirmed_at", "at_risk_at", "notified_at",
  "restricted_at", "lifted_at", "expires_at", "proposed_at", "accepted_at",
]);

/** Files whose rows hang off a session and must move with it. */
const FILES = [
  "sessions.csv", "session_participants.csv", "session_schedule_changes.csv",
  "session_waitlist.csv", "session_reconfirmations.csv", "payment_orders.csv",
  "session_deliverables.csv", "join_windows.csv", "chapter_join_requests.csv",
];

/** Quote-aware split; mirrors src/lib/db/mock/csv.ts. */
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (c !== "\r") field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || (r[0] ?? "").trim() !== "");
}
const quote = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const toCsv = (rows) => rows.map((r) => r.map(quote).join(",")).join("\n") + "\n";

// ── Work out the delta from the live fixture ──────────────────────────
const sessionsPath = join(DIR, "sessions.csv");
if (!existsSync(sessionsPath)) {
  console.log("\nNo mock-data/sessions.csv — nothing to re-base. It will seed fresh.\n");
  process.exit(0);
}

const sessionRows = parseCsv(readFileSync(sessionsPath, "utf8"));

/**
 * ⚠️  TRIM THE HEADER, LIKE csv.ts DOES.
 *
 *     mock-data/sessions.csv carries a UTF-8 BOM, so its first header cell
 *     is "﻿id" and a bare indexOf("id") returns -1. The app is not
 *     affected — `fromCsv` trims every header cell, and `String.trim()`
 *     strips U+FEFF because the spec counts <ZWNBSP> as whitespace. This
 *     script skipped that step and concluded the live fixture was missing.
 */
const header = sessionRows[0].map((h) => h.trim());
const idIdx = header.indexOf("id");
const schedIdx = header.indexOf("scheduled_at");
const live = sessionRows.slice(1).find((r) => r[idIdx] === LIVE_SESSION_ID);

if (!live || !live[schedIdx]) {
  console.error("\n✗ Could not find the live fixture to anchor on. Refusing to guess a delta.\n");
  process.exit(1);
}

const originalT0 = new Date(live[schedIdx]).getTime() - LIVE_OFFSET_MS;
const delta = Date.now() - originalT0;
const days = Math.round(delta / 86_400_000);

if (Math.abs(delta) < 60_000) {
  console.log("\n✓ Already current — nothing to shift.\n");
  process.exit(0);
}

console.log(`\nShifting the seeded dataset forward by ${days} day(s).`);
console.log("The shape is preserved: past stays past, live is live again.\n");

let filesChanged = 0, cellsChanged = 0;
for (const file of FILES) {
  const path = join(DIR, file);
  if (!existsSync(path)) continue;

  const rows = parseCsv(readFileSync(path, "utf8"));
  if (rows.length < 2) continue;

  const cols = rows[0]
    .map((c, i) => (DATE_COLUMNS.has(c.trim()) ? i : -1))
    .filter((i) => i >= 0);
  if (cols.length === 0) continue;

  let touched = 0;
  for (let r = 1; r < rows.length; r += 1) {
    for (const c of cols) {
      const raw = rows[r][c];
      if (!raw) continue;
      const t = new Date(raw).getTime();
      if (Number.isNaN(t)) continue;
      rows[r][c] = new Date(t + delta).toISOString();
      touched += 1;
    }
  }
  if (touched > 0) {
    writeFileSync(path, toCsv(rows), "utf8");
    console.log(`  · ${file} — ${touched} timestamp(s)`);
    filesChanged += 1; cellsChanged += touched;
  }
}

// ── Prove it worked, rather than asserting it ─────────────────────────
const after = parseCsv(readFileSync(sessionsPath, "utf8"));
const statusIdx = after[0].map((h) => h.trim()).indexOf("status");
const now = Date.now();
const joinable = after.slice(1).filter((r) =>
  ["scheduled", "confirmed"].includes(r[statusIdx]) &&
  new Date(r[schedIdx]).getTime() > now
).length;

console.log(`\n${cellsChanged} timestamp(s) across ${filesChanged} file(s).`);
console.log(`Joinable sessions now: ${joinable}`);
if (joinable === 0) {
  console.error("\n✗ Still nothing joinable. The shift did not achieve its purpose.\n");
  process.exit(1);
}
console.log("");
