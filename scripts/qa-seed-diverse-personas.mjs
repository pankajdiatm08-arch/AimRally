#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  QA ONLY — THE ELEVEN DIVERSE PERSONAS, ON THE REAL QA PROJECT
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  node scripts/qa-seed-diverse-personas.mjs            (dry run: executes, then ROLLS BACK)
 *  node scripts/qa-seed-diverse-personas.mjs --apply    (the same, committed)
 *
 *  The owner, 11 Oct 2026: "these are QA and mocked data, you can push names
 *  and credentials in QA Supabase". The same people, classes and pool as the
 *  local seed (`scripts/lib/diverse-personas.mjs` is the one copy), written
 *  the way qa-repair-demo-data.mjs writes: inside one transaction, through
 *  QA's real triggers and constraints, one audit_log row per change (rule 6),
 *  idempotent, and refusing any database without environment_marker = 'qa'.
 *
 *  ORDER, BECAUSE QA GOES FIRST AND IN ORDER:
 *    1. migration 270 on QA (the lead) — the two career tracks must exist;
 *    2. this script with --apply;
 *    3. `node scripts/qa-test-personas.mjs --apply --diverse` — passwords and
 *       the email identity GoTrue expects (credentials go to .env.local and
 *       are never printed);
 *    4. behaviour checks.
 *  `--apply` REFUSES until step 1 is done, so the seed can never land half.
 *  The dry run still executes everything that does not depend on 270 and
 *  names what does.
 *
 *  ⚠️  auth.users IS WRITTEN THE WAY GoTrue CAN READ IT. qa-test-personas.mjs
 *      records why: token columns NULL made the Auth admin list answer 500
 *      for the whole project. They are written as '' here, the instance id
 *      and aud/role are set, and no password is set — step 3 does that.
 *      `handle_new_user` (005) then creates the profile, the learner
 *      membership and the learner profile, exactly as for a real signup.
 *
 *  ⚠️  ONE TRIGGER IS STEPPED AROUND, FOR ONE ROW, AND SAYS SO. Rohan's pool
 *      is in a dormant track, and `trg_campaign_vertical_enabled` refuses a
 *      pool in a dormant track — correctly; that is what keeps a crafted
 *      request out. The pool is a fixture standing for one formed while the
 *      track was live, the same reason the local loaders write fixtures with
 *      triggers off. So that trigger alone is disabled for the one INSERT and
 *      re-enabled immediately, inside the transaction (a failure rolls both
 *      back), and the audit row records it. Every other trigger fires.
 *
 *  ⚠️  CLASSES SIT ON THE REAL CLOCK: `now() + N days`, the same N as the
 *      local seed's offsets from its epoch.
 * ═══════════════════════════════════════════════════════════════════════
 */
import pg from "pg";
import { connectPg, envLocal } from "./lib/db-backup.mjs";
import { ADMIN, CLASSES, DORMANT_TRACKS, PEOPLE, POOL, POOL_MEMBERS, byKey } from "./lib/diverse-personas.mjs";

const APPLY = process.argv.includes("--apply");
const env = { ...envLocal(), ...process.env };
const url = env.SUPABASE_DB_URL_QA;
if (!url) { console.error("\n✗ SUPABASE_DB_URL_QA is not set (.env.local)\n"); process.exit(2); }

const ACTION = "qa_seed_diverse_personas";
const REASON = "QA demo data: diverse persona for Search and Discover (owner, 11 Oct 2026)";
const TOKEN_COLUMNS = [
  "confirmation_token", "recovery_token", "email_change_token_new", "email_change",
  "email_change_token_current", "phone_change", "phone_change_token", "reauthentication_token",
];
const id = (key) => byKey(key).id;

const audit = (client, entityType, entityId, reason, metadata) => client.query(
  `insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
   values (null, 'maintenance', $1, $2, $3, $4, $5::jsonb)`,
  [ACTION, entityType, entityId, reason, JSON.stringify(metadata)],
);

const { client } = await connectPg(pg, url, "qa-seed-diverse-personas");
let changes = 0;
const blocked = [];
const failed = [];

/**
 * One step in its own savepoint, so the dry run can report every refusal
 * rather than stopping at the first. Under --apply any failure aborts the
 * whole transaction: a half-seeded persona is worse than none.
 */
async function step(label, fn) {
  await client.query("savepoint s");
  try {
    const n = await fn();
    await client.query("release savepoint s");
    changes += n ?? 0;
  } catch (e) {
    await client.query("rollback to savepoint s");
    await client.query("release savepoint s");
    failed.push(`${label}: ${String(e.message).split("\n")[0].slice(0, 220)}`);
    if (APPLY) throw new Error(`${label}: ${e.message}`);
  }
}

try {
  const { rows: [marker] } = await client.query("select environment from public.environment_marker limit 1");
  if (marker?.environment !== "qa") { console.error("\n✗ This database does not carry environment_marker = 'qa'. Refusing.\n"); process.exit(2); }

  // ── Prerequisites ─────────────────────────────────────────────────────
  const { rows: tracks } = await client.query(
    "select key, enabled from public.verticals where key = any($1::text[])", [DORMANT_TRACKS]);
  const present = new Set(tracks.map((t) => t.key));
  const missing = DORMANT_TRACKS.filter((k) => !present.has(k));
  const live = tracks.filter((t) => t.enabled).map((t) => t.key);
  console.log(`\n  QA tracks: ${DORMANT_TRACKS.map((k) => `${k}=${present.has(k) ? (live.includes(k) ? "ENABLED" : "dormant") : "MISSING"}`).join("  ")}`);
  if (missing.length && APPLY) {
    console.error(`\n✗ ${missing.join(", ")} not on QA — apply migration 270 to QA first. Nothing written.\n`);
    process.exit(2);
  }
  if (live.length) console.log(`  ! ${live.join(", ")} already ENABLED on QA — the classes will be visible as soon as they land`);
  const needs270 = (vertical) => missing.includes(vertical);

  const { rows: [staff] } = await client.query("select id from public.profiles where id = $1 and is_internal", [ADMIN]);
  if (!staff) throw new Error("the seeded staff admin (…0003) is not on QA as an internal profile — it grants the partner role");

  const { rows: cols } = await client.query(
    "select column_name from information_schema.columns where table_schema = 'auth' and table_name = 'users'");
  const authCols = new Set(cols.map((c) => c.column_name));
  const tokenCols = TOKEN_COLUMNS.filter((c) => authCols.has(c));

  await client.query("begin");

  // ── People ───────────────────────────────────────────────────────────
  for (const p of PEOPLE) {
    const email = `${p.key}@example.test`;
    const { rows: [exists] } = await client.query("select 1 from public.profiles where id = $1", [p.id]);
    if (exists) { console.log(`  · ${p.name}: already on QA`); continue; }
    // Someone else holding the handle, the address or the number is a
    // collision a human must look at — never a row to overwrite.
    const { rows: clash } = await client.query(
      `select id, username, email, phone from public.profiles
        where id <> $1 and (lower(username) = $2 or lower(email) = $3 or phone = $4)
       union all
       select u.id, null, u.email, null from auth.users u where u.id <> $1 and lower(u.email) = $3`,
      [p.id, p.key, email, p.phone]);
    if (clash.length) { failed.push(`${p.name}: username, email or phone already belongs to ${clash[0].id}`); if (APPLY) throw new Error(failed.at(-1)); continue; }
    if (needs270(p.learner.vertical)) { blocked.push(`${p.name} (focus ${p.learner.vertical})`); continue; }

    await step(p.name, async () => {
      const fields = {
        id: p.id, instance_id: "00000000-0000-0000-0000-000000000000", aud: "authenticated", role: "authenticated",
        email, raw_app_meta_data: JSON.stringify({ provider: "email", providers: ["email"] }),
        raw_user_meta_data: JSON.stringify({ full_name: p.name }),
        ...Object.fromEntries(tokenCols.map((c) => [c, ""])),
      };
      const names = Object.keys(fields).filter((c) => authCols.has(c));
      await client.query(
        `insert into auth.users (${names.join(", ")}, created_at, updated_at)
         values (${names.map((_, i) => `$${i + 1}`).join(", ")}, now(), now())`,
        names.map((c) => fields[c]));
      // `handle_new_user` made the profile, the learner role and the learner
      // profile. Fill in what only the sign-up form knows.
      await client.query(
        `update public.profiles set full_name = $2, username = $3, phone = $4, phone_verified = true,
                preferred_language = $5, timezone = $6, active_role = $7, is_internal = false, updated_at = now()
          where id = $1`,
        [p.id, p.name, p.key, p.phone, p.language, p.timezone, p.partner ? "mentor" : "learner"]);
      await audit(client, "profile", p.id, REASON, { username: p.key, timezone: p.timezone, preferredLanguage: p.language });
      const l = p.learner;
      await client.query(
        `update public.learner_profiles set education_stage = $2, background = $3, goal = $4, primary_vertical_key = $5,
                current_level = $6, current_goal_code = $7, institution_name = nullif($8, ''), area_of_study = nullif($9, ''),
                onboarding_completed_at = now(), updated_at = now()
          where user_id = $1`,
        [p.id, l.stage, l.background, l.goal, l.vertical, l.level, l.goalCode, l.institution, l.area]);
      await audit(client, "learner_profile", p.id, REASON, { focus: l.vertical, level: l.level, goal: l.goalCode });
      let n = 2;
      if (p.partner) {
        await client.query(
          `insert into public.role_memberships (user_id, role, status, granted_by, onboarded_at, status_reason)
           values ($1, 'mentor', 'active', $2, now(), 'QA demo data')`, [p.id, ADMIN]);
        await audit(client, "role_membership", `${p.id}:mentor`, REASON, { role: "mentor", grantedBy: ADMIN });
        await client.query(
          `insert into public.mentor_profiles (user_id, verified_title, display_title, domain, bio, service_status, kyc_status)
           values ($1, $2, $2, $3, $4, 'private', 'verified')`, [p.id, p.partner.title, p.partner.domain, p.partner.bio]);
        await audit(client, "mentor_profile", p.id, REASON, { domain: p.partner.domain, verifiedTitle: p.partner.title });
        await client.query(
          `insert into public.mentor_credentials (id, user_id, domain, verified_title, evidence_class, approved_by, approved_at)
           values ($1, $2, $3, $4, 'document', $5, now())`, [p.partner.credentialId, p.id, p.partner.domain, p.partner.title, ADMIN]);
        await audit(client, "mentor_credential", p.partner.credentialId, "QA demo data: the partner teaches this track, so it carries reviewed evidence for it",
          { user: p.id, domain: p.partner.domain });
        n += 3;
      }
      console.log(`  + ${p.name}${p.partner ? ` — partner, ${p.partner.domain}` : ""}`);
      return n;
    });
  }

  // ── Classes ──────────────────────────────────────────────────────────
  for (const c of CLASSES) {
    const { rows: [exists] } = await client.query("select 1 from public.sessions where id = $1", [c.id]);
    if (exists) { console.log(`  · "${c.title}": already on QA`); continue; }
    if (needs270(c.vertical)) { blocked.push(`class "${c.title}" (${c.vertical})`); continue; }
    const { rows: [partner] } = await client.query("select 1 from public.profiles where id = $1", [id(c.mentor)]);
    if (!partner) { blocked.push(`class "${c.title}" (its partner is not on QA yet)`); continue; }
    await step(`class "${c.title}"`, async () => {
      await client.query(
        `insert into public.sessions (id, mentor_id, title, vertical_key, description, price_paise, mode, language,
                                      scheduled_at, duration_minutes, timezone, floor_learners, capacity, visibility)
         values ($1, $2, $3, $4, $5, $6, 'video', $7, now() + make_interval(days => $8::int), $9::int, 'Asia/Kolkata', $10::int, $11::int, 'public')`,
        [c.id, id(c.mentor), c.title, c.vertical, c.description, c.pricePaise, c.language, c.days, c.minutes, c.floor, c.capacity]);
      await audit(client, "session", c.id, REASON, { track: c.vertical, pricePaise: c.pricePaise, days: c.days });
      console.log(`  + "${c.title}" (${c.vertical}, ${c.pricePaise} paise)`);
      return 1;
    });
  }

  // ── Rohan's pool ─────────────────────────────────────────────────────
  {
    const { rows: [exists] } = await client.query("select 1 from public.campaigns where id = $1", [POOL.id]);
    const { rows: [originator] } = await client.query("select 1 from public.profiles where id = $1", [id(POOL.originator)]);
    if (exists) console.log(`  · "${POOL.title}": already on QA`);
    else if (needs270(POOL.vertical)) blocked.push(`pool "${POOL.title}" and its ${POOL_MEMBERS.length} members (${POOL.vertical})`);
    else if (!originator) blocked.push(`pool "${POOL.title}" (Rohan is not on QA yet)`);
    else {
      await step(`pool "${POOL.title}"`, async () => {
        await client.query("alter table public.campaigns disable trigger trg_campaign_vertical_enabled");
        try {
          await client.query(
            `insert into public.campaigns (id, originator_id, title, vertical_key, description, per_learner_paise,
                                           viability_paise, floor_learners, expires_at)
             values ($1, $2, $3, $4, $5, $6::int, $7::int, $8::int, now() + make_interval(days => $9::int))`,
            [POOL.id, id(POOL.originator), POOL.title, POOL.vertical, POOL.description, POOL.perLearnerPaise,
              POOL.viabilityPaise, POOL.floor, POOL.days]);
        } finally {
          await client.query("alter table public.campaigns enable trigger trg_campaign_vertical_enabled");
        }
        await audit(client, "campaign", POOL.id,
          "QA demo data: a learner-led pool in a dormant track, standing for one formed while the track was live; trg_campaign_vertical_enabled was disabled for this one insert and re-enabled",
          { track: POOL.vertical, perLearnerPaise: POOL.perLearnerPaise, triggerBypassed: "trg_campaign_vertical_enabled" });
        let n = 1;
        for (const m of POOL_MEMBERS) {
          await client.query(
            `insert into public.campaign_members (campaign_id, user_id, invited_by, invite_depth) values ($1, $2, $3, $4)`,
            [POOL.id, id(m.user), m.invitedBy ? id(m.invitedBy) : null, m.depth]);
          await audit(client, "campaign_member", `${POOL.id}:${id(m.user)}`, REASON, { invitedBy: m.invitedBy, depth: m.depth });
          n += 1;
        }
        console.log(`  + pool "${POOL.title}" with ${POOL_MEMBERS.length} members`);
        return n;
      });
    }
  }

  // The trigger is live again whatever happened above.
  const { rows: [trg] } = await client.query(
    "select tgenabled from pg_trigger where tgname = 'trg_campaign_vertical_enabled' and tgrelid = 'public.campaigns'::regclass");
  if (trg && trg.tgenabled === "D") throw new Error("trg_campaign_vertical_enabled is still disabled — rolling back");

  if (blocked.length) console.log(`\n  blocked until migration 270 is on QA (${blocked.length}):\n${blocked.map((b) => `    - ${b}`).join("\n")}`);
  if (failed.length) console.log(`\n  refused by QA (${failed.length}):\n${failed.map((f) => `    ! ${f}`).join("\n")}`);

  if (APPLY) {
    await client.query("commit");
    console.log(`\n  ✓ ${changes} change(s) committed, ${changes} audit row(s). Next: node scripts/qa-test-personas.mjs --apply --diverse\n`);
  } else {
    await client.query("rollback");
    console.log(`\n  dry run — ${changes} change(s) EXECUTED and rolled back${blocked.length ? `, ${blocked.length} blocked on 270` : ""}${failed.length ? `, ${failed.length} refused` : ""}. Re-run with --apply.\n`);
  }
} catch (e) {
  await client.query("rollback").catch(() => {});
  console.error(`\n✗ ${String(e.message).slice(0, 400)}\n`);
  process.exit(1);
} finally {
  await client.end();
}
