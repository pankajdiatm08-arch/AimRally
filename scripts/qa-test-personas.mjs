#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  QA TEST PERSONAS THAT CAN ACTUALLY SIGN IN — Supabase QA ONLY
 * ═══════════════════════════════════════════════════════════════════════
 *  Every signed-in journey runs on PGlite through `/api/dev/mock-signin`,
 *  which does not exist on a real Supabase project (rightly: LOCAL_DB only).
 *  So "test it on the real QA project" needs real sign-ins, and on 3 Oct
 *  2026 the QA project could not provide one:
 *
 *    · the seeded `auth.users` rows were inserted by SQL with NULL in the
 *      token columns GoTrue scans as strings — so the Auth admin
 *      "list users" endpoint answered 500 for the whole project, and a
 *      password sign-in for any of those rows fails the same way;
 *    · none of the seeded people has a password.
 *
 *  This script repairs exactly that, for QA, and nothing else:
 *
 *    report (default)   what is wrong, changes nothing
 *    --apply            in ONE transaction: blank (not NULL) the token
 *                       columns on every seeded row; give the three personas
 *                       below a bcrypt password and a confirmed email; add the
 *                       `email` identity row GoTrue expects if it is missing
 *    --extra a,b / --diverse
 *                       also the seeded people with these usernames / the
 *                       eleven diverse personas (scripts/lib/diverse-personas.mjs)
 *    --password-login on|restore
 *                       switch `enableEmailPasswordLogin` through the AUDITED
 *                       `admin_set_flag_rollout` as the seeded staff admin,
 *                       remembering the previous rollout in .env.local so
 *                       `restore` puts it back
 *
 *  ⚠️  PASSWORDS LIVE IN `.env.local`, APPENDED, NEVER PRINTED. Reused if
 *      already there, so re-running does not rotate them under a test run.
 *      The owner keeps every credential in that file on purpose.
 *
 *  ⚠️  QA ONLY. It refuses a URL that is not SUPABASE_DB_URL_QA's project,
 *      and production has no seeded people to repair anyway.
 */
import pg from "pg";
import dns from "node:dns";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { USERNAMES as DIVERSE_USERNAMES } from "./lib/diverse-personas.mjs";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const pwArg = args.includes("--password-login") ? args[args.indexOf("--password-login") + 1] : null;
const die = (m, code = 1) => { console.error(`\n✗ ${m}\n`); process.exit(code); };

const ENV_PATH = join(process.cwd(), ".env.local");
function envLocal() {
  if (!existsSync(ENV_PATH)) return {};
  const out = {};
  for (const line of readFileSync(ENV_PATH, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const env = envLocal();
const rawUrl = process.env.SUPABASE_DB_URL_QA ?? env.SUPABASE_DB_URL_QA ?? "";
if (!/^postgres(?:ql)?:\/\//i.test(rawUrl)) die("Set SUPABASE_DB_URL_QA (the QA project's direct connection string).", 2);

/** The three people every signed-in check needs, by their seeded ids. */
const PERSONAS = [
  { key: "LEARNER", id: "00000000-0000-0000-0000-000000000001", label: "learner" },
  { key: "PARTNER", id: "00000000-0000-0000-0000-000000000002", label: "verified partner" },
  { key: "ADMIN", id: "00000000-0000-0000-0000-000000000003", label: "staff admin" },
];
/**
 * `--extra rahul,gita,dual` — more seeded people by USERNAME, so probes that
 * act as a specific persona can sign in the real way on QA too
 * (`scripts/lib/session.mjs` reads `QA_TEST_<USERNAME>_*`). Resolved below,
 * once connected; an unknown username is reported and skipped.
 */
const EXTRA = args.includes("--extra")
  ? String(args[args.indexOf("--extra") + 1] ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
  : [];
/**
 * `--diverse` — the eleven diverse personas (owner, 11 Oct 2026), by username,
 * through the same path as `--extra`. They exist on QA only once
 * `scripts/qa-seed-diverse-personas.mjs --apply` has run (after migration
 * 270); until then each is reported "no such username on QA" and skipped.
 */
if (args.includes("--diverse")) for (const name of DIVERSE_USERNAMES) if (!EXTRA.includes(name)) EXTRA.push(name);
const TOKEN_COLUMNS = [
  "confirmation_token", "recovery_token", "email_change_token_new", "email_change",
  "email_change_token_current", "phone_change", "phone_change_token", "reauthentication_token",
];

const u = new URL(rawUrl);
let host = u.hostname, servername;
try { const [v6] = await dns.promises.resolve6(u.hostname); if (v6) { host = v6; servername = u.hostname; } } catch { /* IPv4 host */ }
const client = new pg.Client({
  user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
  database: u.pathname.replace(/^\//, "") || "postgres", port: Number(u.port || 5432), host,
  ssl: { rejectUnauthorized: false, ...(servername ? { servername } : {}) }, connectionTimeoutMillis: 20_000,
});
try { await client.connect(); } catch (e) {
  if (e.code === "28P01") die("Password refused (28P01). Not retrying: failed logins count toward an IP ban.", 2);
  die(`could not connect: ${e.message}`, 2);
}
const q = (sql, p) => client.query(sql, p);

if (EXTRA.length) {
  const { rows } = await q(`select id, lower(username) as username from public.profiles where lower(username) = any($1::text[])`, [EXTRA]);
  for (const name of EXTRA) {
    const hit = rows.find((r) => r.username === name);
    if (!hit) { console.log(`  --extra ${name}: no such username on QA — skipped`); continue; }
    if (PERSONAS.some((p) => p.id === hit.id)) continue;
    PERSONAS.push({ key: name.toUpperCase().replace(/[^A-Z0-9]/g, "_"), id: hit.id, label: name });
  }
}

const { rows: cols } = await q(
  `select column_name from information_schema.columns where table_schema = 'auth' and table_name = 'users'`);
const have = new Set(cols.map((c) => c.column_name));
const tokenCols = TOKEN_COLUMNS.filter((c) => have.has(c));
const nullCheck = tokenCols.map((c) => `${c} is null`).join(" or ") || "false";

const { rows: broken } = await q(`select count(*)::int n from auth.users where ${nullCheck}`);
const { rows: people } = await q(
  `select u.id, u.email, (u.encrypted_password is not null and u.encrypted_password <> '') as has_pw,
          u.email_confirmed_at is not null as confirmed,
          exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email') as has_identity
     from auth.users u where u.id = any($1::uuid[])`, [PERSONAS.map((p) => p.id)]);

console.log(`\n  QA auth.users rows with NULL token columns (breaks GoTrue): ${broken[0].n}`);
for (const p of PERSONAS) {
  const r = people.find((x) => x.id === p.id);
  console.log(`  ${p.label.padEnd(18)} ${r ? `${String(r.email).replace(/^(.{3}).*(@.*)$/, "$1…$2").padEnd(30)} password:${r.has_pw} confirmed:${r.confirmed} email-identity:${r.has_identity}` : "NOT FOUND"}`);
}

if (APPLY) {
  const creds = [];
  await q("begin");
  try {
    if (tokenCols.length) {
      const set = tokenCols.map((c) => `${c} = coalesce(${c}, '')`).join(", ");
      const res = await q(`update auth.users set ${set} where ${nullCheck}`);
      console.log(`\n  blanked NULL token columns on ${res.rowCount} row(s)`);
    }
    for (const p of PERSONAS) {
      const r = people.find((x) => x.id === p.id);
      if (!r?.email) { console.log(`  ${p.label}: no email on the seeded row — skipped`); continue; }
      const pw = env[`QA_TEST_${p.key}_PASSWORD`] || `${randomBytes(15).toString("base64url")}Aa1!`;
      await q(
        `update auth.users
            set encrypted_password = extensions.crypt($2, extensions.gen_salt('bf')),
                email_confirmed_at = coalesce(email_confirmed_at, now()),
                aud = coalesce(nullif(aud, ''), 'authenticated'),
                role = coalesce(nullif(role, ''), 'authenticated'),
                instance_id = coalesce(instance_id, '00000000-0000-0000-0000-000000000000'),
                updated_at = now()
          where id = $1::uuid`, [p.id, pw]);
      if (!r.has_identity) {
        // Separate, explicitly typed parameters: one `$1` used as both uuid
        // and text is "inconsistent types deduced" in Postgres.
        await q(
          `insert into auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
           values (gen_random_uuid(), $1::uuid, jsonb_build_object('sub', $3::text, 'email', $2::text, 'email_verified', true),
                   'email', $3::text, now(), now(), now())`, [p.id, r.email, p.id]);
      }
      creds.push({ key: p.key, email: r.email, pw, isNew: !env[`QA_TEST_${p.key}_PASSWORD`] });
      console.log(`  ${p.label}: password set${r.has_identity ? "" : ", email identity added"}`);
    }
    await q("commit");
  } catch (e) {
    await q("rollback");
    die(`apply failed, nothing changed: ${e.message}`);
  }
  const fresh = creds.filter((c) => c.isNew);
  if (fresh.length) {
    appendFileSync(ENV_PATH,
      `\n# QA test personas (scripts/qa-test-personas.mjs, ${new Date().toISOString().slice(0, 10)}) — QA ONLY, seeded people\n` +
      fresh.map((c) => `QA_TEST_${c.key}_EMAIL=${c.email}\nQA_TEST_${c.key}_PASSWORD=${c.pw}`).join("\n") + "\n");
    console.log(`  ${fresh.length} credential pair(s) appended to .env.local (values not printed)`);
  }
}

if (pwArg === "on" || pwArg === "restore") {
  const { rows: f } = await q(`select rollout from public.feature_flags where key = 'enableEmailPasswordLogin'`);
  if (!f.length) die("enableEmailPasswordLogin does not exist on QA");
  const current = f[0].rollout;
  const target = pwArg === "on" ? "all" : (env.QA_PASSWORD_LOGIN_PREVIOUS_ROLLOUT || "none");
  if (pwArg === "on" && !env.QA_PASSWORD_LOGIN_PREVIOUS_ROLLOUT) {
    appendFileSync(ENV_PATH, `QA_PASSWORD_LOGIN_PREVIOUS_ROLLOUT=${current}\n`);
  }
  await q("begin");
  try {
    // As the seeded staff admin, through the audited RPC — not a raw update.
    await q(`select set_config('request.jwt.claims', json_build_object('sub', $1::text, 'role', 'authenticated')::text, true)`, [PERSONAS[2].id]);
    await q(`select set_config('request.jwt.claim.sub', $1, true)`, [PERSONAS[2].id]);
    await q("set local role authenticated");
    await q(`select public.admin_set_flag_rollout('enableEmailPasswordLogin', $1, $2)`,
      [target, `QA signed-in test run (${pwArg}) — scripts/qa-test-personas.mjs`]);
    await q("commit");
    console.log(`\n  enableEmailPasswordLogin: ${current} → ${target} (audited)`);
  } catch (e) {
    await q("rollback");
    die(`could not switch the flag: ${e.message}`);
  }
}

await client.end();
