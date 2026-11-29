#!/usr/bin/env node
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  THE MINIMUM SAFE NEXT VERSION. RAISE IT WHEN A PATCH LANDS.
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ⚠️  THIS GATE WAS A FALSE GREEN, AND THAT IS THE WORST KIND OF GATE.
 *
 *     The floor sat at **15.5.21** while the project shipped 15.5.23 and
 *     Next had published **15.5.24** for the 15.5 line. So the check passed,
 *     reported "framework security ok", and told nobody that a patched
 *     release existed. A security gate whose floor is never raised stops
 *     being a gate the first time upstream moves — it just certifies
 *     whatever is installed.
 *
 *     Raised to 15.5.24 and the project upgraded to match. When the next
 *     advisory lands, change this number in the same commit as the upgrade;
 *     a floor below the installed version can only ever say yes.
 *
 *     ⚠️  This is a FLOOR, not a freshness check. It cannot know that a
 *         newer patch exists — that needs a registry lookup, which a gate
 *         running offline in CI must not depend on. Pair it with dependency
 *         update monitoring; the floor catches a downgrade, monitoring
 *         catches an upstream release.
 */
const minimum = [15, 5, 24];
function tuple(v) {
  const m = String(v ?? "").replace(/^[^0-9]*/, "").match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1).map(Number) : null;
}
function gte(a, b) {
  for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
  return true;
}
const next = tuple(pkg.dependencies?.next);
const env = tuple(pkg.devDependencies?.["@next/env"]);
const eslint = tuple(pkg.devDependencies?.["eslint-config-next"]);
const failures = [];
if (!next || !gte(next, minimum)) failures.push(`next must be >= 15.5.21; found ${pkg.dependencies?.next ?? "missing"}`);
if (!env || !next || env.join(".") !== next.join(".")) failures.push(`@next/env must match Next exactly; found ${pkg.devDependencies?.["@next/env"] ?? "missing"}`);
if (!eslint || !next || eslint.join(".") !== next.join(".")) failures.push(`eslint-config-next must match Next exactly; found ${pkg.devDependencies?.["eslint-config-next"] ?? "missing"}`);
if (failures.length) {
  for (const failure of failures) console.error(`✗ ${failure}`);
  console.error("Release blocked: regenerate package-lock.json with npm after upgrading the three Next packages together.");
  process.exit(1);
}
console.log(`✓ Next.js security baseline satisfied (${next.join(".")}).`);
