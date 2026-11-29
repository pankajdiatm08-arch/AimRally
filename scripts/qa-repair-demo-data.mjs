#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  QA ONLY — MAKE THE DEMO DATA HONEST (outside review, 9 Oct 2026)
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  node scripts/qa-repair-demo-data.mjs            (dry run: executes, then ROLLS BACK)
 *  node scripts/qa-repair-demo-data.mjs --apply    (the same, committed)
 *
 *  The review of the 9 Oct capture found, and a read-only query confirmed on
 *  QA, the same demo-data faults the local seed had:
 *
 *   1. Classes taught OUTSIDE the partner's verified track — Anita (BPSC
 *      only) on SSC, Bank PO, SDET and full-stack classes; another partner on
 *      a Bank PO class. The product promises partners teach only where they
 *      hold reviewed evidence, and migration 260 now refuses new ones; these
 *      rows predate it. Fix: reviewed credentials where the persona plausibly
 *      holds one (Anita: SSC, IBPS PO), and the two TECH classes move to the
 *      seeded tech partner (who gains an SDET credential) — only if nothing
 *      money-bearing points at them.
 *   2. Descriptions that hard-code counts or states ("four of us want it",
 *      "three parts have finished … deliberately caught mid-flight"). The rule:
 *      a description never states a count or a state; those are calculated.
 *
 *  The DRY RUN EXECUTES every statement inside a transaction and rolls back,
 *  so it proves the repair passes QA's real triggers and constraints before
 *  anything is kept. Refuses any database without environment_marker = 'qa'.
 *  One audit_log row per change (CLAUDE.md rule 6). Idempotent.
 */
import pg from "pg";
import { connectPg, envLocal } from "./lib/db-backup.mjs";

const APPLY = process.argv.includes("--apply");
const env = { ...envLocal(), ...process.env };
const url = env.SUPABASE_DB_URL_QA;
if (!url) { console.error("\n✗ SUPABASE_DB_URL_QA is not set (.env.local)\n"); process.exit(2); }

const ANITA = "00000000-0000-0000-0000-000000000002";
const TECH = "00000000-0000-0000-0000-00000000000b";
const STAFF = "00000000-0000-0000-0000-000000000003";
const TECH_CLASSES = ["11111111-1111-4111-8111-000000000013", "11111111-1111-4111-8111-000000000014"];
const CREDENTIALS = [
  { user: ANITA, domain: "ssc", title: "SSC CGL 2025 Tier II Qualifier" },
  { user: ANITA, domain: "bank_po", title: "IBPS PO 2025 Mains Qualifier" },
  { user: TECH, domain: "sdet", title: "SDET lead, 5 years of test automation" },
];
// Matched by the stale wording itself, so a row already repaired is left alone.
const DESCRIPTIONS = [
  { table: "sessions", like: "A long sprint deliberately caught mid-flight%", to: "Twelve parts of SSC CGL quant, back to back. Join from wherever the class has reached; you pay only for the parts still to come." },
  { table: "sessions", like: "Four of us wanted this and found a partner for it.%", to: "A group that formed first, then found its partner." },
  { table: "campaigns", like: "Four of us wanted this and went looking for a partner.%", to: "We formed this group first and went looking for a partner." },
  { table: "campaigns", like: "Nobody is teaching this and four of us want it.%", to: "Nobody is teaching this yet, and we want it." },
];
// Titles that state a state or a count (outside review, 12 Oct: "(live now)"
// beside "Not open yet"). The page and the card say those from data.
const TITLES = [
  { from: "SSC CGL Tier-2 — quant speed drills (live now)", to: "SSC CGL Tier-2 — quant speed drills" },
  { from: "BPSC Mains intensive — 3 milestones", to: "BPSC Mains intensive" },
  { from: "SSC CGL Quant Sprint — 12 parts, join from where it is", to: "SSC CGL Quant Sprint" },
];

const audit = (client, entityType, entityId, reason, metadata) => client.query(
  `insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
   values (null, 'maintenance', 'qa_repair_demo_data', $1, $2, $3, $4::jsonb)`,
  [entityType, entityId, reason, JSON.stringify(metadata)],
);

const { client } = await connectPg(pg, url, "qa-repair-demo-data");
let changes = 0;
try {
  const { rows: [marker] } = await client.query("select environment from public.environment_marker limit 1");
  if (marker?.environment !== "qa") { console.error("\n✗ This database does not carry environment_marker = 'qa'. Refusing.\n"); process.exit(2); }
  await client.query("begin");

  // ── 1a. Credentials ──────────────────────────────────────────────────
  // Sanjay Iyer exists only on QA (he took a learner-formed Bank PO pool in a
  // QA session), so he is found by name and by holding the partner role.
  const { rows: [sanjay] } = await client.query(
    `select p.id from public.profiles p join public.role_memberships r on r.user_id = p.id and r.role = 'mentor' and r.status = 'active'
      where p.full_name = 'Sanjay Iyer' limit 1`);
  const credentials = sanjay ? [...CREDENTIALS, { user: sanjay.id, domain: "bank_po", title: "IBPS PO 2024 Mains Qualifier" }] : CREDENTIALS;
  for (const c of credentials) {
    const { rows: [who] } = await client.query("select full_name from public.profiles where id = $1", [c.user]);
    if (!who) { console.log(`  · ${c.user}: no such profile on QA — skipped`); continue; }
    const { rowCount } = await client.query(
      "select 1 from public.mentor_credentials where user_id = $1 and domain = $2 and revoked_at is null", [c.user, c.domain]);
    if (rowCount) { console.log(`  · ${who.full_name} already holds a live ${c.domain} credential`); continue; }
    const { rows: [ins] } = await client.query(
      `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class, approved_by, approved_at)
       values ($1, $2, $3, 'document', $4, now()) returning id`, [c.user, c.domain, c.title, STAFF]);
    await audit(client, "mentor_credential", ins.id, "QA demo data: the persona teaches this track, so it carries reviewed evidence for it", { user: c.user, domain: c.domain, title: c.title });
    console.log(`  + ${who.full_name}: ${c.domain} — ${c.title}`); changes++;
  }

  // ── 1b. The two tech classes move to the tech partner ────────────────
  for (const id of TECH_CLASSES) {
    const { rows: [s] } = await client.query("select title, mentor_id from public.sessions where id = $1", [id]);
    if (!s) { console.log(`  · ${id}: not on QA — skipped`); continue; }
    if (s.mentor_id === TECH) { console.log(`  · "${s.title}" already taught by the tech partner`); continue; }
    const { rows: [money] } = await client.query(
      `select (select count(*) from public.payment_orders where session_id = $1)::int as orders,
              (select count(*) from public.payouts p join public.payment_orders o on o.id = p.order_id where o.session_id = $1)::int as payouts`, [id]);
    if (money.orders || money.payouts) { console.log(`  ! "${s.title}": ${money.orders} order(s), ${money.payouts} payout(s) point at it — NOT moved (the payee would change)`); continue; }
    await client.query("update public.sessions set mentor_id = $1, updated_at = now() where id = $2", [TECH, id]);
    await audit(client, "session", id, "QA demo data: a tech class moves to the seeded tech partner (the BPSC partner holds no tech credential)", { from: s.mentor_id, to: TECH });
    console.log(`  ~ "${s.title}" → the tech partner`); changes++;
  }

  // ── 1b'. A class that CANNOT move gets its partner the credential ────
  // Owner, 10 Oct: "these are QA and mocked data, you can push names and
  // credentials in QA". A class with orders behind it stays with its partner
  // (each order carries its own mentor_id, so moving the class would split
  // payee from teacher), and the partner gains reviewed evidence for that
  // track instead. Cancelled classes included: they still show on a profile.
  const TRACK_TITLES = {
    fde: "Full-stack engineer, 3 years shipping product",
    bhu_entrance: "BHU UET 2025 Qualifier",
  };
  {
    const { rows: stuck } = await client.query(`
      select distinct s.mentor_id, s.vertical_key, p.full_name from public.sessions s join public.profiles p on p.id = s.mentor_id
       where s.vertical_key <> 'general'
         and exists (select 1 from public.payment_orders o where o.session_id = s.id)
         and not exists (select 1 from public.mentor_credentials mc where mc.user_id = s.mentor_id and mc.domain = s.vertical_key and mc.revoked_at is null)`);
    for (const r of stuck) {
      const title = TRACK_TITLES[r.vertical_key];
      if (!title) { console.log(`  ! ${r.full_name} — ${r.vertical_key}: no demo title known, left for a human`); continue; }
      const { rows: [ins] } = await client.query(
        `insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class, approved_by, approved_at)
         values ($1, $2, $3, 'document', $4, now()) returning id`, [r.mentor_id, r.vertical_key, title, STAFF]);
      await audit(client, "mentor_credential", ins.id, "QA demo data: a class with orders behind it cannot move, so its partner carries reviewed evidence for its track", { user: r.mentor_id, domain: r.vertical_key, title });
      console.log(`  + ${r.full_name}: ${r.vertical_key} — ${title} (the class has orders, so it stays)`); changes++;
    }
  }

  // ── 1c. Anything still outside its partner's verified track ─────────
  const { rows: still } = await client.query(`
    select s.title, s.vertical_key, s.status, p.full_name from public.sessions s join public.profiles p on p.id = s.mentor_id
     where s.vertical_key <> 'general' and s.status not in ('cancelled', 'completed')
       and not exists (select 1 from public.mentor_credentials mc where mc.user_id = s.mentor_id and mc.domain = s.vertical_key and mc.revoked_at is null)`);
  for (const r of still) console.log(`  ! still outside its track (bookable): ${r.full_name} — ${r.title} (${r.vertical_key}, ${r.status})`);

  // ── 1d. "3 milestones" in a title, no stages behind it (cvt #4) ──────
  // The class titled "BPSC Mains intensive — 3 milestones" gets the three
  // payment stages its title promises, as the local seed now has. Only when it
  // has none and has not begun (266 freezes stages after the start).
  {
    const S2 = "11111111-1111-4111-8111-000000000002";
    const { rows: [s] } = await client.query("select title, scheduled_at from public.sessions where id = $1", [S2]);
    const { rows: [n] } = await client.query("select count(*)::int c from public.session_deliverables where session_id = $1", [S2]);
    if (s && n.c === 0 && new Date(s.scheduled_at) > new Date()) {
      const stages = ["Stage 1 — answer-writing framework", "Stage 2 — two marked practice answers", "Stage 3 — written feedback and a mock interview"];
      for (let i = 0; i < stages.length; i++) {
        await client.query(
          "insert into public.session_deliverables (session_id, label, sort_order, tranche) values ($1, $2, $3, $4)",
          [S2, stages[i], i, i + 1]);
      }
      await audit(client, "session", S2, "QA demo data: a title promising 3 milestones gets the 3 payment stages it names", { stages });
      console.log(`  + "${s.title}": 3 payment stages`); changes++;
    } else if (s) console.log(`  · "${s.title}": ${n.c} stage(s) already, or it has begun — left alone`);
  }

  // ── 2. Descriptions that state counts or states ───────────────────────
  for (const d of DESCRIPTIONS) {
    const { rows } = await client.query(`select id, title from public.${d.table} where description like $1`, [d.like]);
    for (const r of rows) {
      await client.query(`update public.${d.table} set description = $1 where id = $2`, [d.to, r.id]);
      await audit(client, d.table === "sessions" ? "session" : "campaign", r.id, "QA demo data: a description must not state a count or a state; those are calculated", { to: d.to });
      console.log(`  ~ ${d.table} "${r.title}": description rewritten`); changes++;
    }
  }

  // ── 2b. Titles that state a state or a count ─────────────────────────
  for (const t of TITLES) {
    const { rows } = await client.query("select id from public.sessions where title = $1", [t.from]);
    for (const r of rows) {
      await client.query("update public.sessions set title = $1 where id = $2", [t.to, r.id]);
      await audit(client, "session", r.id, "QA demo data: a title must not state a state or a count; those are calculated", { from: t.from, to: t.to });
      console.log(`  ~ "${t.from}" -> "${t.to}"`); changes++;
    }
  }

  if (APPLY) { await client.query("commit"); console.log(`\n  ✓ ${changes} change(s) committed, ${changes} audit row(s)\n`); }
  else { await client.query("rollback"); console.log(`\n  dry run — ${changes} change(s) EXECUTED and rolled back. Re-run with --apply.\n`); }
} catch (e) {
  await client.query("rollback").catch(() => {});
  console.error(`\n✗ ${String(e.message).slice(0, 400)}\n`);
  process.exit(1);
} finally {
  await client.end();
}
