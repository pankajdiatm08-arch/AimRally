#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  WHAT CAN A SIGNED-OUT CALLER EXECUTE ON THE REAL SUPABASE PROJECT?
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  npm run qa:anon-surface        (needs SUPABASE_DB_URL_QA)
 *
 *  ⚠️  THIS CAN ONLY BE ANSWERED AGAINST A CONNECTED PROJECT. The PGlite
 *      harness runs `grant execute on all functions in schema public to anon,
 *      authenticated` after the migrations, so no test there can see a
 *      `revoke` succeed or fail. This repo's anon-surface holes (205, 206 and
 *      225) were each found by measuring a live project, never by a test.
 *
 *  ⚠️  `revoke ... from public` IS NOT ENOUGH ON SUPABASE. Default privileges
 *      grant EXECUTE on new functions to `anon`, `authenticated` and
 *      `service_role` as SEPARATE grants, and revoking from PUBLIC removes
 *      none of them. Migration 051 read as service-role-only and left
 *      `apply_support_email_webhook` (a volatile write) callable by anybody
 *      holding the anon key until 225.
 *
 *  THE MEASURE is 206's own: security-definer functions in `public` that
 *  `anon` can execute AND whose body carries no auth.uid() / require_scope /
 *  is_admin / has_scope guard. A guarded function is allowed to be callable —
 *  it denies at run time. An unguarded one is a door.
 *
 *  Each such function must be DECIDED: named in migration 206 (which triaged
 *  all 137 it found, kept or revoked, with a reason) or listed in
 *  DECIDED_SINCE below with the migration that decided it. Anything else is a
 *  finding, and the script exits 1.
 *
 *  ⚠️  A CHECK THAT CANNOT CONNECT MUST NOT PASS. Exit 2, not 0. "Clean"
 *      because nothing ran is the signature defect of this repository.
 *
 *  KNOWN LIMIT, stated rather than hidden: a function named in 206 that is
 *  later re-granted to anon would be classed as "decided". The allowlist is
 *  by name, not by ACL. Tighten it if that ever matters.
 */
import pg from "pg";
import dns from "node:dns";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

// The direct host is IPv6-only; make that explicit rather than trusting the
// resolver's default ordering.
dns.setDefaultResultOrder("verbatim");

/** Unguarded anon-executable functions decided AFTER 206, with where. */
const DECIDED_SINCE = {
  invite_preview: "223/261 — a signed-out recipient must read their own invite; four-key payload (verdict, campaignId, poolOpen, inviterFirstName: first word only, 254's rules), asserted; token is 122 random bits",
  /*
   * 230/231 DISPATCHERS. Each body only routes, on the hyper flag's audience,
   * to a `_hyper` or `_pre230`/`_pre231` clone — and EVERY callee carries the
   * auth.uid()/scope guard itself and is NOT anon-executable directly
   * (measured on QA, 4 Oct 2026). Called as anon on QA: explore returns the
   * public catalogue that signed-out /search already shows; the other three
   * return 0 rows. The static regex cannot see a guard one call deep, which
   * is the only reason these surfaced.
   */
  recommend_learning_feed_explore: "230 — dispatcher; signed-out search is a product surface, callees guarded (QA-measured)",
  recommended_mentors_for_learner: "230 — dispatcher; callees guarded, anon gets 0 rows (QA-measured)",
  mentor_opportunity_feed: "230 — dispatcher; callees guarded, anon gets 0 rows (QA-measured)",
  partner_demand_summary: "231 — dispatcher; callees guarded, anon gets 0 rows even at p_min_learners=1 (QA-measured)",
  referral_inviter_preview: "254 — a signed-out visitor holding a shared /r/<code> link reads the sharer's first name only; flag-gated (ships OFF), NULL on every refusal; reveals code existence by design",
  partner_onboarding_state: "306 — the platform's published joining rule (documents/approval/instant); one key, no personal data; signed-out copy depends on it",
};

function loadEnvLocal() {
  const p = join(process.cwd(), ".env.local");
  if (!existsSync(p)) return {};
  const out = {};
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  }
  return out;
}

const url = process.env.SUPABASE_DB_URL_QA ?? loadEnvLocal().SUPABASE_DB_URL_QA ?? "";
if (!/^postgres(?:ql)?:\/\//i.test(url)) {
  console.error("\n✗ NOT RUN. SUPABASE_DB_URL_QA is not set. This is not a pass.\n");
  process.exit(2);
}

const dir = join(process.cwd(), "supabase", "migrations");
const m206 = readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith("206_"))), "utf8");

const client = new pg.Client({
  connectionString: url,
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 20_000,
});
try {
  await client.connect();
} catch (e) {
  console.error(`\n✗ NOT RUN. Could not connect: ${e.code ?? ""} ${e.message}`);
  if (e.code === "ENOTFOUND" || e.code === "ENETUNREACH" || e.code === "ENOENT") {
    console.error("  The direct Supabase host is IPv6-only. A VPN that drops the IPv6 route, or Node's");
    console.error("  resolver ignoring AAAA records, produces exactly this. This is not a pass.");
  }
  if (e.code === "28P01") {
    console.error("  Password refused. Do NOT retry in a loop: failed logins count toward an IP ban.");
  }
  console.error("");
  process.exit(2);
}

const { rows: totals } = await client.query(
  `select count(*) filter (where p.prosecdef)::int as definers,
          count(*) filter (where p.prosecdef and has_function_privilege('anon', p.oid, 'execute'))::int as anon_definers
     from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public'`,
);
const { rows } = await client.query(
  `select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.provolatile
     from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('anon', p.oid, 'execute')
      and p.prosrc !~* '(auth\\.uid\\(\\)|require_scope|is_admin\\(|has_scope\\()'
    order by p.proname`,
);
await client.end();

const decided = [];
const findings = [];
for (const r of rows) {
  const by206 = new RegExp(`\\b${r.proname}\\b`).test(m206);
  if (by206) decided.push({ ...r, by: "206" });
  else if (DECIDED_SINCE[r.proname]) decided.push({ ...r, by: DECIDED_SINCE[r.proname] });
  else findings.push(r);
}

console.log(`\nsecurity-definer functions: ${totals[0].definers}; executable by anon: ${totals[0].anon_definers}`);
console.log(`unguarded and anon-executable (non-trigger): ${rows.length}`);
console.log(`  decided (206 or later): ${decided.length}`);
console.log(`  UNDECIDED:              ${findings.length}\n`);

if (findings.length) {
  console.log("UNDECIDED — each is callable by anybody holding the anon key and checks nothing itself:");
  for (const f of findings) {
    console.log(`   ${f.provolatile === "v" ? "WRITE?" : "read  "}  ${f.proname}(${f.args})`);
  }
  console.log("\nFor each: revoke from public, anon AND authenticated (naming all three), grant to service_role");
  console.log("or authenticated as the caller needs, and add a probe. Or decide it in DECIDED_SINCE with a reason.\n");
  process.exit(1);
}
console.log("✓ every unguarded anon-executable function has been decided by name.\n");
