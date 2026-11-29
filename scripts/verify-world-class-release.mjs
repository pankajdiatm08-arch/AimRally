#!/usr/bin/env node
/**
 * Dependency-free release contracts for the September 18 UI/UX and finance
 * hardening pass. This intentionally uses only Node so it can still run when
 * a package registry is unavailable during packaging or incident response.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path) => readFileSync(resolve(process.cwd(), path), "utf8");
const checks = [];
const check = (name, fn) => {
  fn();
  checks.push(name);
  console.log(`PASS ${name}`);
};

const layout = read("src/app/layout.tsx");
const profile = read("src/app/settings/profile/ProfileFocusEditor.tsx");
const search = read("src/app/search/page.tsx");
const css = read("src/app/globals.css");
const mentor = read("src/app/mentor/page.tsx");
const earnings = read("src/app/mentor/earnings/page.tsx");
const payments = read("src/lib/payments/service.ts");
const flags = read("mock-data/feature_flags.csv");
const migration = read("supabase/migrations/203_tds_is_a_separate_dormant_control.sql");
const mockRpc = read("src/lib/db/mock/rpc.ts");
const errorCodes = read("src/lib/api/codes.ts");
const errorResponses = read("src/lib/api/response.ts");
const shooter = read("scripts/shoot-screens.mjs");

check("Search is a primary mobile destination for signed-in and anonymous visitors", () => {
  // Since 253 ("one navigation on a phone") a signed-in learner reaches Search
  // from the bottom bar, so the hamburger carries it only for anonymous visitors.
  const start = layout.indexOf("<MobileMenu");
  const end = layout.indexOf("</MobileMenu>", start);
  assert.ok(start >= 0 && end > start, "MobileMenu block not found");
  const block = layout.slice(start, end);
  assert.equal((block.match(/href:\s*"\/search",\s*label:\s*"Search"/g) ?? []).length, 1, "anonymous hamburger lost Search");
  const bottomNav = read("src/components/navigation/bottomNav.ts");
  assert.match(bottomNav, /\{\s*key:\s*"search",\s*href:\s*"\/search",\s*label:\s*"Search"\s*\}/, "bottom bar lost Search");
  assert.match(bottomNav, /signedIn\s*===\s*true\s*&&\s*(?:input\.)?activeRole\s*===\s*"learner"/, "bottom bar no longer shown to signed-in learners");
});

check("Learning profile has timeout, error and retry states", () => {
  assert.match(profile, /setTimeout\(\(\)=>controller\.abort\(\),15000\)/);
  assert.match(profile, /loadState==="error"/);
  assert.match(profile, /Your profile did not load/);
  assert.match(profile, />Try again</);
  assert.doesNotMatch(profile, /if\(!focus\)return\s*<[^>]+>Loading your learning profile/);
});

check("Adaptive profile questions cancel stale requests and expose retry", () => {
  assert.match(profile, /new AbortController\(\)/);
  assert.match(profile, /setOnboarding\(\{enabled:false,questions:\[\]\}\)/);
  assert.match(profile, /Retry questions/);
});

check("TDS is independent from invoice GST and dormant by default", () => {
  const start = payments.indexOf("export async function releasePayout");
  const end = payments.indexOf("\n/**", start + 10);
  const release = payments.slice(start, end === -1 ? undefined : end);
  assert.match(release, /isEnabled\("enableTdsDeductions"\)/);
  assert.doesNotMatch(release, /isEnabled\("enableTaxOnInvoices"\)/);
  const row = flags.split(/\r?\n/).find((line) => line.startsWith("enableTdsDeductions,"));
  assert.ok(row, "TDS seed row missing");
  assert.match(row, /^enableTdsDeductions,false,/);
  assert.match(row, /,false,false,false,false,true,enablePayouts,none$/);
  assert.match(migration, /TDS must ship off/);
});

check("TDS cannot bypass finance scope, the flag or approved tax configuration", () => {
  assert.match(migration, /perform public\.require_scope\('finance'\)/);
  assert.match(migration, /feature_flags_for_current_user\('admin'\)/);
  assert.match(migration, /FEATURE_DISABLED: TDS deductions are switched off/);
  assert.match(migration, /set the platform TAN before enabling TDS deductions/);
  assert.match(migration, /replace the placeholder TDS rate before enabling deductions/);
  assert.match(migration, /revoke all on function public\.apply_payout_tds\(uuid\) from public/);
  assert.match(migration, /grant execute on function public\.apply_payout_tds\(uuid\) to authenticated/);
  assert.match(mockRpc, /requireScope\(store, uid, "finance"\)/);
  assert.match(mockRpc, /flagOnForMe\(store, "enableTdsDeductions", uid\)/);
  assert.match(mockRpc, /action: "payout\.tds_applied"/);
  assert.match(errorCodes, /CONFIGURATION_REQUIRED:\s*409/);
  assert.match(errorResponses, /case "CONFIGURATION_REQUIRED"/);
});

check("TDS and TAN stay out of current earnings UI unless enabled or historical", () => {
  assert.match(earnings, /const showTds = tdsEnabled \|\| Boolean\(/);
  assert.match(earnings, /\{showTds && \(/);
  assert.match(earnings, /showTds && statement\.tan/);
});

check("Screenshot assessment setup reuses one real product fixture", () => {
  assert.match(shooter, /let assessmentFixturePromise = null/);
  assert.match(shooter, /run\.title === ASSESSMENT_FIXTURE_TITLE/);
  assert.match(shooter, /async "40-assessments"\(persona\)[\s\S]*ensureAssessmentFixture\(persona\)/);
  assert.match(shooter, /async "46-assessment-result"\(persona\)[\s\S]*return ensureAssessmentFixture\(persona\)/);
});

check("Visual system has semantic colour, elevation and progressive disclosure", () => {
  for (const token of [
    "--canvas-end",
    ".dashboard-hero",
    ".search-hero",
    ".metric-card",
    ".action-chip",
    ".reveal-panel",
    ".empty-state",
  ]) assert.ok(css.includes(token), `${token} missing`);
  assert.match(mentor, /additionalSessions/);
  assert.match(mentor, /<details className="reveal-panel/);
  assert.match(search, /const limit = 10/);
  assert.match(search, /data-domain=\{verticalCategory \?\? "general"\}/);
});

console.log(`\n${checks.length}/${checks.length} September release contracts passed.`);
