#!/usr/bin/env node
/**
 * DOES THE CREDIT EXPIRY SWEEP ACTUALLY EXPIRE ANYTHING?
 *
 * The sweep already reported `creditExpired: 0` and passed. That is a vacuous
 * pass and nothing else: the fixtures hold no lapsed credit, so zero is what
 * a completely broken implementation returns too. Same mistake as the first
 * race probe, which reported PASS on five FEATURE_DISABLED responses.
 *
 * So this script MAKES a lapsed entry, then asserts three things the ledger
 * design turns on:
 *
 *   1. the sweep posts a negative `expiry` entry — expiry is an ENTRY, not a
 *      deletion, so a learner asking where 300 rupees went has a line to
 *      point at
 *   2. the spendable balance was already correct beforehand, because
 *      `credit_balance` ignores a lapsed row — the sweep must not change
 *      anybody's total
 *   3. a second sweep expires nothing further. Cron runs as often as it
 *      likes; a sweep that double-posts would drive the balance negative
 *
 * WRITES THE LEDGER CSV IN $MOCK_DATA_DIR — never the real mock-data/ (see below).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";

const BASE = process.argv[2] ?? process.env.PROBE_BASE ?? process.env.BASE_URL ?? "http://127.0.0.1:3100";
/*
 * ⚠️  PLANT WHERE THE SERVER READS, AND NEVER IN THE REAL FIXTURES.
 *
 *     This wrote `mock-data/learner_credit_ledger.csv` unconditionally. Two
 *     problems, both seen on 3 Oct 2026: against a mock server started with
 *     MOCK_DATA_DIR (the safe way to run a writing probe) the planted rows
 *     landed in a directory the server was not reading, so every check
 *     reported balance 0 against a correct sweep; and the hand-edited
 *     fixtures were being rewritten by a test, protected only by an
 *     on-exit restore that a crash or a kill skips.
 *
 *     So: MOCK_DATA_DIR must be set to the SAME directory the server under
 *     test uses, and the real `mock-data/` is refused outright.
 */
const DATA_DIR = process.env.MOCK_DATA_DIR?.trim() ?? "";
if (!DATA_DIR || resolve(DATA_DIR) === resolve("mock-data")) {
  console.error(
    "\n  Set MOCK_DATA_DIR to the throwaway directory the mock server was started with\n" +
    "  (copy mock-data/*.csv into it first). This probe will not write the real fixtures.\n");
  process.exit(2);
}
const LEDGER = join(DATA_DIR, "learner_credit_ledger.csv");
const RAVI = "00000000-0000-0000-0000-000000000001";

let bad = 0;
const check = (label, pass, detail) => {
  console.log(`  ${pass ? "PASS" : "FAIL"} ${label}${detail ? ` - ${detail}` : ""}`);
  if (!pass) bad++;
};

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ as }),
  });
  return (r.headers.getSetCookie?.() ?? []).join("; ");
}

async function sweep() {
  const res = await fetch(`${BASE}/api/cron/campaign-sweep`, {
    method: "POST", headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
  });
  const j = await res.json().catch(() => ({}));
  return { ok: j.ok === true, creditExpired: j.data?.creditExpired };
}

/**
 * Read off the page, not recomputed here. There is no GET endpoint for a
 * balance — the only reader is `/credit`, which calls `credit_balance` in the
 * driver. Recomputing the sum in this script would test my own arithmetic
 * twice and the server's not at all.
 *
 * The rupee sign is matched by code point rather than written literally: a
 * PowerShell round-trip through this file already corrupted it once.
 */
const RUPEE = String.fromCharCode(0x20b9);

async function balancePaise() {
  const cookie = await cookieFor("learner");
  const res = await fetch(`${BASE}/credit`, { headers: { cookie } });
  const html = await res.text();
  const m = html.match(new RegExp(`tracking-tight[^>]*>${RUPEE}([\\d,]+(?:\\.\\d+)?)<`));
  return { status: res.status, paise: m ? Math.round(Number(m[1].replace(/,/g, "")) * 100) : null };
}

function ledgerRows() {
  const lines = readFileSync(LEDGER, "utf8").trim().split(/\r?\n/);
  const header = lines[0].split(",");
  return lines.slice(1).filter(Boolean).map((line) => {
    // Naive split is safe here: every field this probe asserts on is a uuid,
    // an integer or an ISO instant, and the rows are written by this script.
    const cells = line.split(",");
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""]));
  });
}

async function setFlag(key, on) {
  const cookie = await cookieFor("admin");
  const r = await fetch(`${BASE}/api/admin/flags`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify({ scope: "flag", key, enabled: on, reason: `credit expiry probe: ${key}` }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) throw new Error(`could not set ${key}: ${j.error?.code}`);
}

async function waitFor(key, expected, timeoutMs = 30_000) {
  const started = Date.now();
  const cookie = await cookieFor("admin");
  while (Date.now() - started < timeoutMs) {
    const r = await fetch(`${BASE}/api/config`, { headers: { cookie } });
    const b = await r.json().catch(() => ({}));
    if (b.data?.flags?.[key] === expected) return true;
    await new Promise((res) => setTimeout(res, 800));
  }
  return false;
}

if (!process.env.CRON_SECRET) {
  console.log("CRON_SECRET must be set in this shell.");
  process.exit(1);
}

console.log(`\nCredit expiry sweep - ${BASE}\n`);

/**
 * The rail has to be ON for `/credit` to exist at all — the page 404s
 * otherwise, and 404 is the RIGHT answer for a switched-off rail. A first run
 * of this probe read three `null` balances off those 404s and reported them as
 * failures of the sweep, which they were not. The prerequisite belongs here.
 */
await setFlag("enableStoreCreditRail", true);
if (!(await waitFor("enableStoreCreditRail", true))) {
  console.log("  SKIP  the store credit rail would not switch on");
  process.exit(1);
}

// ── Plant two entries: one lapsed yesterday, one good for a month ────────
const lapsed = randomUUID();
const live = randomUUID();
const yesterday = new Date(Date.now() - 86_400_000).toISOString();
const nextMonth = new Date(Date.now() + 30 * 86_400_000).toISOString();
const now = new Date().toISOString();

/**
 * ⚠️  `refund_credit`, NOT `refund`. Migration 159 constrains this column to
 *     ('refund_credit','spend','expiry','admin_adjustment','promotional'),
 *     and this probe planted `refund` — a value the schema has never
 *     allowed. It passed anyway because the MOCK has no CHECK constraints,
 *     and it only surfaced when the fixtures were loaded into real Postgres
 *     and `seedCsv.test.ts` reported a CHECK violation on rows this script
 *     had written.
 *
 * ⚠️  AND IT IS PUT BACK. The file is a COMMITTED fixture. This wrote two
 *     rows and never removed them, so three runs left six rows behind and
 *     the next reader inherited them. CLAUDE.md already carries the rule —
 *     "an arrangement that mutates shared fixtures must be idempotent" —
 *     and this was worse than non-idempotent, it was cumulative.
 */
const LEDGER_BEFORE = readFileSync(LEDGER, "utf8");
const restoreLedger = () => {
  try { writeFileSync(LEDGER, LEDGER_BEFORE); } catch { /* nothing to undo */ }
};
process.on("exit", restoreLedger);

{
  const text = LEDGER_BEFORE.replace(/\s+$/, "");
  const rows = [
    `${lapsed},${RAVI},30000,refund_credit,,,,Credit that lapsed yesterday,,${yesterday},${now}`,
    `${live},${RAVI},50000,refund_credit,,,,Credit good for another month,,${nextMonth},${now}`,
  ];
  writeFileSync(LEDGER, `${text}\n${rows.join("\n")}\n`);
  console.log("  planted 300 lapsed yesterday and 500 valid for a month");
}

// A fresh request re-reads the CSVs; give the driver a beat regardless.
await new Promise((r) => setTimeout(r, 1500));

// ── 1. The spendable balance already excludes the lapsed entry ──────────
{
  const b = await balancePaise();
  check(
    "the lapsed 300 is already unspendable",
    b.paise === 50_000,
    `balance = ${JSON.stringify(b.paise)} (expected 50000, the live entry only), page ${b.status}`
  );
}

// ── 2. The sweep posts the negative entry ───────────────────────────────
{
  const s = await sweep();
  check("the sweep completes", s.ok);
  check("it expired exactly one entry", s.creditExpired === 1, `creditExpired = ${s.creditExpired}`);

  const expiries = ledgerRows().filter((r) => r.kind === "expiry" && r.user_id === RAVI);
  check("a negative expiry entry was written", expiries.length === 1, `${expiries.length} expiry row(s)`);
  check(
    "it is exactly the lapsed amount, negated",
    expiries[0]?.delta_paise === "-30000",
    `delta_paise = ${expiries[0]?.delta_paise}`
  );
  check(
    "the original entry was NOT deleted",
    ledgerRows().some((r) => r.id === lapsed),
    "expiry is an entry, never a deletion - the history has to stay readable"
  );
}

// ── 3. The balance did not move ─────────────────────────────────────────
{
  const b = await balancePaise();
  check(
    "the spendable balance is unchanged",
    b.paise === 50_000,
    `balance = ${JSON.stringify(b.paise)} - the sweep tidies the ledger, it does not take money`
  );
}

// ── 4. Idempotency. Cron runs as often as it likes. ────────────────────
{
  const s = await sweep();
  check("a second sweep expires nothing further", s.creditExpired === 0, `creditExpired = ${s.creditExpired}`);
  const expiries = ledgerRows().filter((r) => r.kind === "expiry" && r.user_id === RAVI);
  check("still one expiry entry, not two", expiries.length === 1, `${expiries.length} expiry row(s)`);

  const b = await balancePaise();
  check("and the balance did not go negative", b.paise === 50_000, `balance = ${JSON.stringify(b.paise)}`);
}

console.log(`\n${bad === 0 ? "all checks passed" : `${bad} check(s) failed`}\n`);
process.exit(bad === 0 ? 0 : 1);
