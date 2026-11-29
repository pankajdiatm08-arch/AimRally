#!/usr/bin/env node
/**
 * Product-language invariants that carry functional meaning.
 *
 * These are deliberately narrower than `check-user-facing-copy.mjs`: they
 * stop stale promises and prototype labels from returning on the high-trust
 * landing and partner-demand surfaces.
 */
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\/\/.*$/gm, " ");
const home = read("src/app/page.tsx");
const hero = read("src/components/landing/LearningNetworkBanner.tsx");
const demand = read("src/app/mentor/demand/page.tsx");
const flags = read("mock-data/feature_flags.csv");

const failures = [];
const forbid = (where, text, label) => {
  if (where.includes(text)) failures.push(label ?? `forbidden copy: ${text}`);
};

forbid(home, "The price drops as more people join.", "landing promises continuous dynamic pricing, which is not a product invariant");
forbid(home, "Find classes and learning pools", "landing search omits people from a people-aware search");
forbid(hero, "Proven, not claimed", "hero overstates reviewed evidence as proof");
forbid(demand, "Look at this", "partner CTA is placeholder copy");
forbid(demand, "Yours, and short of learners", "partner heading is prototype/awkward copy");
forbid(demand, "Move it or cancel it", "partner risk action is unnecessarily abrupt");

const certificateRow = flags.split(/\r?\n/).find((line) => line.startsWith("enableCertificates,"));
const certificatesOn = certificateRow?.split(",")[1]?.trim().toLowerCase() === "true";
if (!certificatesOn && /attendance-backed certificates/i.test(home)) {
  failures.push("landing advertises attendance-backed certificates while enableCertificates is OFF");
}

if (failures.length) {
  console.error(`\n✗ ${failures.length} product-copy invariant(s) failed`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log("✓ product copy matches current capabilities and action semantics");
