#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SWITCH THE NEW FEATURES ON — AND SEARCH/DISCOVER MUST NOT MOVE
 * ═══════════════════════════════════════════════════════════════════════
 *  The owner's rule for every feature added on 3 Oct 2026: separate module,
 *  admin-flag driven, and it must not change existing functionality. The
 *  golden (`probe-search-discover-golden.mjs`) already proves "new features
 *  OFF changes nothing". This proves the stronger half: with Promote (228),
 *  in-app calls (229) and the mobile bottom bar (232) switched ON for every
 *  audience, every one of the golden's search, recommendation and page
 *  cases still returns exactly what the baseline recorded.
 *
 *  Flags are switched through the audited admin API and restored exactly
 *  (rollout and audiences) in `finally`, including on Ctrl-C.
 *  Local drivers only. Exit: the golden's own exit code.
 *
 *  Usage: node scripts/probe-new-features-on-golden.mjs [baseUrl] [--golden file]
 */
import { spawnSync } from "node:child_process";
import { flagSwitch } from "./lib/flag-switch.mjs";

const BASE = (process.argv.find((a) => a.startsWith("http")) ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const gi = process.argv.indexOf("--golden");
const GOLDEN = gi === -1 ? "tests/golden/search-discover.json" : process.argv[gi + 1];
const NEW_FLAGS = ["enablePromoteChannels", "enableInAppCalls", "enableMobileBottomNav"];

async function cookieFor(as) {
  const r = await fetch(`${BASE}/api/dev/mock-signin`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ as }) });
  if (!r.ok) throw new Error(`mock-signin ${as}: ${r.status} (local drivers only)`);
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
}

const sw = flagSwitch(BASE, cookieFor, "new-features-on golden");
let code = 1;
const restore = async () => {
  const keys = await sw.restore().catch((e) => { console.log(`  !! restore failed: ${e.message}`); return []; });
  if (keys.length) console.log(`  restored: ${keys.join(", ")}`);
};
process.on("SIGINT", async () => { await restore(); process.exit(130); });
try {
  for (const key of NEW_FLAGS) await sw.set(key, true);
  console.log(`\n  switched ON for every audience: ${NEW_FLAGS.join(", ")}`);
  // A flag change reaches a server process within its 5s config cache.
  await new Promise((r) => setTimeout(r, 6_000));
  const run = spawnSync(process.execPath, ["scripts/probe-search-discover-golden.mjs", BASE, "--golden", GOLDEN], {
    stdio: "inherit", env: { ...process.env, GOLDEN_SWITCHED_ON: NEW_FLAGS.join(",") },
  });
  code = run.status ?? 1;
} finally {
  await restore();
}
process.exit(code);
