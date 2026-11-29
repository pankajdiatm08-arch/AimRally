#!/usr/bin/env node
/**
 * Clear the persisted rate-limit ledger.
 *
 * ⚠️  THE LIMITER SURVIVES A SERVER RESTART, AND IT SURVIVED MY SNAPSHOT
 *     RESTORE TOO. `rate_limit_hits.csv` is a real table (the shared
 *     limiter from J1, so three instances cannot add up to three times the
 *     allowance), which means:
 *
 *       · restarting the dev server does NOT reset it, and
 *       · restoring a snapshot taken AFTER the limit was consumed restores
 *         the consumed state.
 *
 *     Both of those cost me a probe result that read as "the feature does
 *     not work" when the feature was fine and my own repetition had used up
 *     the allowance. Run this between exploratory passes.
 *
 *     The header is kept, so the table stays valid rather than becoming an
 *     empty file the CSV reader has to guess about.
 */
import { readFileSync, writeFileSync } from "node:fs";

const p = "mock-data/rate_limit_hits.csv";
const lines = readFileSync(p, "utf8").split("\n");
const header = lines[0];
const removed = lines.slice(1).filter((l) => l.trim().length > 0).length;

writeFileSync(p, `${header}\n`);
console.log(`cleared ${removed} rate-limit hit(s) — header kept`);
console.log("restart the dev server if it has the table cached in memory.");
