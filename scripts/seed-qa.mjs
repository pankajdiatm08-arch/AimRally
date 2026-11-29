#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  QA SEED — TEST DATA. NEVER RUNS AGAINST PRODUCTION.
 * ═══════════════════════════════════════════════════════════════════════
 *  Three independent guards, because a seed script pointed at production
 *  is one of the classic ways to destroy real data:
 *
 *    1. --env must be exactly "qa"
 *    2. the target URL must not match SUPABASE_URL_PROD
 *    3. the database must carry an environment marker set to "qa"
 *
 *  Usage:  npm run seed:qa
 * ═══════════════════════════════════════════════════════════════════════
 */
// The SDK is imported LAZILY, after the guards below. A seed script
// pointed at production must fail on the guard, not on a missing module.

const args = process.argv.slice(2);
const value = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const ENV = value("env") ?? "qa";

function die(m) { console.error("\n✗ " + m + "\n"); process.exit(1); }

// ── Guard 1: only qa ──────────────────────────────────────────────────
if (ENV !== "qa") die("Seeding is only permitted against QA.");

const URL = process.env.SUPABASE_URL_QA;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY_QA;
const PROD_URL = process.env.SUPABASE_URL_PROD;

if (!URL || !KEY) die("Set SUPABASE_URL_QA and SUPABASE_SERVICE_ROLE_KEY_QA.");

// ── Guard 2: the QA url must not be the prod url ──────────────────────
if (PROD_URL && URL.trim() === PROD_URL.trim()) {
  die("SUPABASE_URL_QA equals SUPABASE_URL_PROD. Refusing to seed.");
}

// ── All three guards passed. Only now do we need the SDK. ────────────
let sb;

async function main() {
  console.log("\n▸ Seeding QA:", URL);

  const { createClient } = await import("@supabase/supabase-js").catch(() => {
    die("Dependencies not installed. Run `npm install` first.");
  });
  sb = createClient(URL, KEY, { auth: { persistSession: false } });

  // ── Guard 3: the database must identify itself as qa ────────────────
  const { data: marker } = await sb
    .from("environment_marker").select("environment").maybeSingle();

  if (!marker) {
    die(
      "No environment marker found. Run this once in the QA SQL editor:\n\n" +
      "  create table if not exists public.environment_marker (\n" +
      "    environment text primary key check (environment in ('qa','prod'))\n" +
      "  );\n" +
      "  insert into public.environment_marker (environment) values ('qa')\n" +
      "    on conflict do nothing;\n"
    );
  }
  if (marker.environment !== "qa") {
    die(`Target database identifies as "${marker.environment}". Refusing to seed.`);
  }
  console.log("  ✓ environment marker confirms QA");

  // ── Verticals: everything ON in QA so testers can reach every path ──
  const { error: vErr } = await sb.from("verticals")
    .update({ enabled: true })
    .in("key", ["bpsc", "bhu_entrance", "cuet", "tech", "gate"]);
  if (vErr) die("verticals: " + vErr.message);
  console.log("  ✓ test verticals enabled (gym + dietician left dormant for flag tests)");

  // ── Flags: enable the ones under active development ─────────────────
  for (const key of ["enableFreeSessions", "enableConsumerPooling", "enableStudentCampaigns"]) {
    await sb.from("feature_flags").update({ enabled: true }).eq("key", key);
  }
  console.log("  ✓ development flags enabled");

  // ── Allowlist a test domain so admin grants are testable in QA ──────
  await sb.from("admin_email_domains")
    .upsert({ domain: "qa.mentorpool.test", note: "QA seed" }, { onConflict: "domain" });
  console.log("  ✓ QA admin domain allowlisted");

  console.log("\n✓ QA seeded.");
  console.log("  Note: gym and dietician stay dormant on purpose — the");
  console.log("  dormant-vertical tests need something that is actually off.\n");
}

main().catch((e) => die(e.message));
