#!/usr/bin/env node
/**
 * One register row for the session-refresh fix.
 *
 * ⚠️  Through Node, not PowerShell. Piping a file through
 *     `-replace | Set-Content` double-encoded every em-dash in a script
 *     earlier today and the repair attempt destroyed the file.
 */
import { readFileSync, writeFileSync } from "node:fs";

const PATH = "tests/REGRESSION.md";
const lines = readFileSync(PATH, "utf8").split("\n");

const ROW = "| A signed-in session survives its access token expiring — the rotated refresh token is persisted by `refreshSessionCookies` in the middleware | Supabase access tokens last an hour and refresh tokens rotate. A Server Component cannot write a cookie in Next 15, so `db()` caught and discarded the rotated pair with a comment saying \"middleware refreshes instead\" — and `middleware.ts` did no auth work at all. The browser would keep presenting the OLD refresh token; past Supabase's short reuse-grace window, reuse detection can revoke the whole token family and sign the learner out mid-session with no explanation. Worse, a refresh that happened to fire inside a route handler DID persist, so the bug appeared and vanished depending on which surface touched auth first | `refresh.test.ts` — 9 cases: a rotated token reaches the response, chunked `sb-…auth-token.0/.1` sessions are recognised, `getUser` (validated) is used rather than `getSession` (trusts the cookie), no auth cookie means no client is even constructed, and an unreachable auth server resolves instead of 500ing every page | unit | covered at the unit tier only — latent and never observed, because nothing in this codebase has ever run against a live Supabase project. Needs one real QA login left idle past the token lifetime to confirm |";

let last = -1;
for (let i = 0; i < lines.length; i++) if (lines[i].startsWith("|")) last = i;
if (last < 0) throw new Error("no table row found");

lines.splice(last + 1, 0, ROW);
writeFileSync(PATH, lines.join("\n"), "utf8");
console.log(`inserted 1 row after line ${last + 1}`);
