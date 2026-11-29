#!/usr/bin/env node
/** One-shot patch, as a file: PowerShell mangles escaped quotes in `node -e`. */
import { readFileSync, writeFileSync } from "node:fs";

const p = "src/app/quick-match/page.tsx";
let t = readFileSync(p, "utf8");

const IMPORT_ANCHOR = 'import { getConfig, isEnabled } from "@/lib/config/flags";';
if (!t.includes("categoryTakesAdvisory")) {
  t = t.replace(IMPORT_ANCHOR,
    `${IMPORT_ANCHOR}\nimport { categoryTakesAdvisory } from "@/lib/advisory/applicability";`);
}

const HELPER = `  /**
   * Whether THIS partner can take a career or workplace request.
   *
   * ⚠️  THE TYPECHECK FOUND THIS CALL SITE, NOT A REVIEW. After the profile
   *     page was gated, the very same advisory shortcut was still reachable
   *     from quick-match with no field check at all — a third open door.
   *     Making the prop REQUIRED rather than optional is what surfaced it; a
   *     default of \`false\` would have closed it silently and a default of
   *     \`true\` would have left it open.
   *
   *     Fails closed when a recommendation carries no vertical: the shortcut
   *     is simply absent, and the profile page — which does know the field —
   *     still offers it correctly.
   */
  const takesAdvisoryFor = (item: LearningRecommendation) => categoryTakesAdvisory(
    cfg.verticals.find((v) => v.key === String(item.metadata?.verticalKey ?? ""))?.category
  );
`;

const ANCHOR = "const availabilityOn=";
if (!t.includes("takesAdvisoryFor =") && !t.includes("takesAdvisoryFor=")) {
  if (!t.includes(ANCHOR)) { console.log("ANCHOR NOT FOUND"); process.exit(1); }
  t = t.replace(ANCHOR, `${HELPER}${ANCHOR}`);
}

writeFileSync(p, t);
console.log("patched quick-match");
