#!/usr/bin/env node
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { compiledBrand } from "./lib/compiled-brand.mjs";
const root = process.cwd();
const read = (p) => readFileSync(`${root}/${p}`, "utf8");
const checks = [];
const check = (name, ok) => checks.push({ name, ok: Boolean(ok) });
const brand = read("src/config/brand.ts");
const sessionCard = read("src/components/sessions/SessionCard.tsx");
const liveTrack = read("src/components/discovery/LiveTrackShelf.tsx");
const pkg = JSON.parse(read("package.json"));
check("brand name is environment configurable", brand.includes("NEXT_PUBLIC_BRAND_NAME"));
check("brand slogan is environment configurable", brand.includes("NEXT_PUBLIC_BRAND_SLOGAN"));
check("brand tagline is environment configurable", brand.includes("NEXT_PUBLIC_BRAND_TAGLINE"));
// Resolved by importing brand.ts, not by grepping its text: the old grep matched a
// COMMENT and could not fail. Asserts the property, not a literal name.
const resolvedDefault = await compiledBrand({ ignoreEnvOverrides: true });
check("compiled default brand name is a non-empty string", typeof resolvedDefault.name === "string" && resolvedDefault.name.trim().length > 0);
check("compiled default is not the retired product name", !/learn\s*relay/i.test(resolvedDefault.name));
check("session cards have domain artwork", sessionCard.includes("DomainArtwork"));
check("session cards remain whole-card links", sessionCard.includes("<Link") && sessionCard.includes("card-interactive"));
check("Live Track cards have domain artwork", liveTrack.includes("DomainArtwork"));
check("Live Track remains horizontally scrollable", liveTrack.includes("scroll-shelf"));
check("Live Track retains in-shelf filtering", liveTrack.includes("live-track-filter"));
check("QA load driver exists", existsSync(`${root}/scripts/capacity/run-http-load.mjs`));
check("post-load invariant checker exists", existsSync(`${root}/scripts/capacity/verify-qa-invariants.mjs`));
check("capacity documentation exists", existsSync(`${root}/docs/CAPACITY_CERTIFICATION.md`));
check("package exposes capacity load", pkg.scripts?.["capacity:load"]);
check("package exposes capacity invariant verification", pkg.scripts?.["capacity:verify"]);
const publicSurface = ["src/app", "src/components"];
const hasLegacyBrand = (relativeDir) => {
  const absoluteDir = `${root}/${relativeDir}`;
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    const child = `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (hasLegacyBrand(child)) return true;
      continue;
    }
    if (!entry.isFile() || !/\.(ts|tsx)$/.test(entry.name)) continue;
    if (read(child).includes("MentorPool")) return true;
  }
  return false;
};
for (const dir of publicSurface) {
  check(`public source under ${dir} has no hard-coded legacy brand`, !hasLegacyBrand(dir));
}
for (const c of checks) console.log(`${c.ok ? "PASS" : "FAIL"} ${c.name}`);
const failed = checks.filter((c) => !c.ok);
console.log(`\nV18 brand/scale contracts: ${checks.length - failed.length}/${checks.length}`);
if (failed.length) process.exit(1);
