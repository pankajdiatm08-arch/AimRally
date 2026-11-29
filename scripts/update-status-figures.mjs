#!/usr/bin/env node
/**
 * Update the measured figures in docs/STATUS.md after migration 147.
 *
 * `docs:verify` counts the tree and refuses to pass while STATUS.md
 * disagrees, which is why these get updated rather than left to rot. Written
 * through Node because two of the lines contain em-dashes and a PowerShell
 * round-trip has already mangled a file today.
 */
import { readFileSync, writeFileSync } from "node:fs";

const PATH = "docs/STATUS.md";
let text = readFileSync(PATH, "utf8");

const EDITS = [
  ["| Migrations | **146** | +127 (020–146) |",
   "| Migrations | **147** | +128 (020–147) |"],
  ["| Tables | **198** (RLS enabled on all 198; 189 have explicit policies and 9 RPC-only tables intentionally deny direct access: phone challenge, campaign waiting room, partner availability/queue, scratchpad/revisions, and action items) | +158 |",
   "| Tables | **199** (RLS enabled on all 199; 190 have explicit policies and 9 RPC-only tables intentionally deny direct access: phone challenge, campaign waiting room, partner availability/queue, scratchpad/revisions, and action items) | +159 |"],
  ["| DB functions | **644** | +576 |", "| DB functions | **645** | +577 |"],
  ["| RLS policies | **289** | +216 |", "| RLS policies | **290** | +217 |"],
  ["| API route files | **221** + 1 non-API route handler (`/auth/callback`) | +169 |",
   "| API route files | **223** + 1 non-API route handler (`/auth/callback`) | +171 |"],
  ["| TypeScript files / lines | **750 / 103,784** | +588 / +87,295 |",
   "| TypeScript files / lines | **755 / 104,774** | +593 / +88,285 |"],
  ["| Mock CSV tables seeded | **197** | +158 |", "| Mock CSV tables seeded | **198** | +159 |"],
];

let applied = 0;
for (const [from, to] of EDITS) {
  if (!text.includes(from)) { console.error(`NOT FOUND, skipped:\n  ${from.slice(0, 70)}…`); continue; }
  text = text.replace(from, to);
  applied++;
}
writeFileSync(PATH, text, "utf8");
console.log(`applied ${applied}/${EDITS.length} figure updates`);
