/**
 * BEHAVIOUR CHECKS ON THE REAL SUPABASE QA PROJECT, using its own seed data.
 *
 * Why this exists: every one of these was only ever proven on PGlite, and
 * PGlite re-grants EXECUTE on every function after the migrations, so it
 * structurally cannot prove a `revoke`. This runs against real Supabase roles
 * and real grants.
 *
 * Every scenario runs inside a transaction that is ROLLED BACK. Nothing here
 * writes to QA. Prints PASS / FAIL per check; exits non-zero on any FAIL.
 */
import pg from "pg";
import dns from "node:dns";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/*
 * Run with `npm run qa:behaviour`. Needs SUPABASE_DB_URL_QA.
 *
 * ⚠️  A CHECK THAT CANNOT CONNECT MUST NOT PASS: every connection failure exits 2.
 * ⚠️  The direct host is IPv6-only and Node's getaddrinfo drops AAAA records on a
 *     machine without a configured IPv6 address (misleading ENOTFOUND). So the
 *     address is resolved with dns.resolve6 and connected to by literal.
 * ⚠️  Needs seed data. A scenario with no suitable row prints SKIP, and a run in
 *     which EVERY scenario skipped exits 3 rather than reporting a pass.
 */
function envLocal() {
  const p = join(process.cwd(), ".env.local");
  if (!existsSync(p)) return {};
  const out = {};
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "").replace(/\\\$/g, "$");
  }
  return out;
}
const rawUrl = process.env.SUPABASE_DB_URL_QA ?? envLocal().SUPABASE_DB_URL_QA ?? "";
if (!/^postgres(?:ql)?:\/\//i.test(rawUrl)) { console.error("\n✗ NOT RUN: SUPABASE_DB_URL_QA is not set. This is not a pass.\n"); process.exit(2); }
const u = new URL(rawUrl);
let host = u.hostname, servername;
if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
  try { const [v6] = await dns.promises.resolve6(host); if (v6) { servername = host; host = v6; } } catch { /* IPv4 host */ }
}
const c = new pg.Client({
  host, port: Number(u.port || 5432), user: decodeURIComponent(u.username), database: u.pathname.replace(/^\//, "") || "postgres",
  password: decodeURIComponent(u.password),
  ssl: { rejectUnauthorized: false, ...(servername ? { servername } : {}) },
  connectionTimeoutMillis: 20000,
});
try { await c.connect(); }
catch (e) { console.error(`\n✗ NOT RUN: could not connect (${e.code ?? ""} ${e.message}). This is not a pass.\n`); process.exit(2); }
let skipped = 0;

let pass = 0, fail = 0;
const ok = (label, cond, detail = "") => {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${detail ? `  — ${detail}` : ""}`); }
};
const one = async (sql, p = []) => (await c.query(sql, p)).rows[0];

/** Run `fn` as a role with real JWT claims, inside a transaction we always roll back. */
async function asRole(role, uid, fn) {
  await c.query("begin");
  try {
    if (role !== "postgres") await c.query(`set local role ${role}`);
    const claims = JSON.stringify(uid ? { sub: uid, role } : { role });
    await c.query("select set_config('request.jwt.claims', $1, true)", [claims]);
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    await c.query("select set_config('request.jwt.claim.role', $1, true)", [role]);
    return await fn();
  } finally {
    await c.query("rollback");
  }
}
/** Call something that may raise; return the message (or null if it succeeded). */
async function raises(sql, p = []) {
  await c.query("savepoint sp");
  try { await c.query(sql, p); await c.query("release savepoint sp"); return null; }
  catch (e) { await c.query("rollback to savepoint sp"); return e.message; }
}

console.log("\nA. REAL GRANTS (PGlite cannot prove these)");
const priv = (role, fn) => one(`select has_function_privilege('${role}', '${fn}', 'execute') as v`).then((r) => r.v);
ok("assert_mentor_may_teach_in is NOT executable by authenticated", !(await priv("authenticated", "public.assert_mentor_may_teach_in(uuid,text)")));
ok("assert_mentor_may_teach_in is NOT executable by anon", !(await priv("anon", "public.assert_mentor_may_teach_in(uuid,text)")));
ok("invite_preview IS executable by anon (a signed-out recipient needs it)", await priv("anon", "public.invite_preview(text)"));
const anonFns = (await c.query(
  `select p.proname from pg_proc p join pg_namespace s on s.oid=p.pronamespace
    where s.nspname='public' and has_function_privilege('anon', p.oid, 'execute') order by 1`)).rows.map((r) => r.proname);
console.log(`        (public functions executable by anon: ${anonFns.length})`);
console.log(`        ${anonFns.slice(0, 40).join(", ")}${anonFns.length > 40 ? ", …" : ""}`);
// (An earlier version asserted "< 60 anon-executable functions". That premise was wrong: 206 allows
// GUARDED functions to stay callable, since they deny at run time. The meaningful measure is the
// UNGUARDED ones, which `npm run qa:anon-surface` checks. Here: the specific hole 225 closed.)
const WH = "public.apply_support_email_webhook(text,text,text,timestamptz,text,jsonb)";
ok("apply_support_email_webhook is NOT executable by anon (225)", !(await priv("anon", WH)));
ok("apply_support_email_webhook is NOT executable by authenticated (225)", !(await priv("authenticated", WH)));
ok("apply_support_email_webhook IS executable by service_role (the Resend route needs it)", await priv("service_role", WH));
await asRole("anon", null, async () => {
  const m = await raises(
    "select public.apply_support_email_webhook($1,$2,$3,now(),null,'{}'::jsonb)",
    ["forged-svix-id", "email.delivered", "forged-provider-id"]);
  ok("a signed-out caller is refused when they actually TRY it", m?.includes("permission denied"), m ?? "it was ACCEPTED");
});

console.log("\nB. A SIGNED-OUT RECIPIENT AND THE INVITE (223)");
const tok = await one("select token from public.campaign_invites where status = 'sent' and expires_at > now() limit 1");
if (!tok) skipped++, console.log("  SKIP  no live invite in QA seed data");
else {
  await asRole("anon", null, async () => {
    const seen = await one("select count(*)::int n from public.campaign_invites").catch((e) => ({ n: `refused:${e.code}` }));
    ok("anon cannot read campaign_invites directly", seen.n === 0 || String(seen.n).startsWith("refused"), `saw ${seen.n}`);
    const good = (await one("select public.invite_preview($1) as j", [tok.token])).j;
    ok("a valid token previews as 'valid' for anon", good?.verdict === "valid", JSON.stringify(good)?.slice(0, 120));
    // 261 widened it from two keys to four, by name; still no identity or contact.
    ok("the preview payload is exactly the FOUR keys 261 ships",
      JSON.stringify(Object.keys(good ?? {}).sort()) === JSON.stringify(["campaignId", "inviterFirstName", "poolOpen", "verdict"]),
      Object.keys(good ?? {}).join(","));
    ok("…and carries no inviter id, invitee id or contact",
      !["inviterId", "inviter_id", "inviteeId", "invitee_id", "inviteeContact", "invitee_contact", "token", "id"]
        .some((k) => Object.prototype.hasOwnProperty.call(good ?? {}, k)),
      JSON.stringify(good)?.slice(0, 160));
    const bad = (await one("select public.invite_preview($1) as j", ["not-a-real-token-0000"])).j;
    ok("an invented token previews as 'not_found'", bad?.verdict === "not_found", JSON.stringify(bad));
  });
}

console.log("\nC. CO-TEACHING ON REAL DATA (224) — rolled back");
const s = await one(
  `select s.id as session_id, s.mentor_id as lead, s.vertical_key
     from public.sessions s
     join public.mentor_credentials lc on lc.user_id = s.mentor_id and lc.domain = s.vertical_key
    where s.vertical_key <> 'general' and s.status = 'scheduled'
      -- A track with a SECOND verified partner, so the positive control below can run.
      -- (12 Oct: once single-partner tracks were seeded, 'limit 1' picked one of
      -- them and the 'accepted' check vanished without a SKIP: 48 checks became 47.)
      and exists (select 1 from public.mentor_credentials o where o.domain = s.vertical_key and o.user_id <> s.mentor_id)
    order by s.scheduled_at limit 1`);
if (!s) skipped++, console.log("  SKIP  no scheduled session whose lead holds a credential in its own track");
else {
  const right = await one(
    `select user_id from public.mentor_credentials where domain = $1 and user_id <> $2 limit 1`, [s.vertical_key, s.lead]);
  const wrong = await one(
    `select c.user_id from public.mentor_credentials c
      where c.domain <> $1 and c.user_id <> $2
        and not exists (select 1 from public.mentor_credentials x where x.user_id = c.user_id and x.domain = $1) limit 1`,
    [s.vertical_key, s.lead]);
  console.log(`        session track '${s.vertical_key}'; co-mentor candidates: right=${right ? "found" : "none"} wrong=${wrong ? "found" : "none"}`);
  await asRole("authenticated", s.lead, async () => {
    if (wrong) {
      const m = await raises("select public.add_co_mentor($1,$2,$3)", [s.session_id, wrong.user_id, 1000]);
      ok("a co-mentor verified ONLY in another track is refused", m?.startsWith("NOT_VERIFIED_IN_DOMAIN"), m ?? "it SUCCEEDED");
    }
    if (right) {
      const m = await raises("select public.add_co_mentor($1,$2,$3)", [s.session_id, right.user_id, 1000]);
      ok("a co-mentor verified in the session's track is accepted", m === null, m ?? "");
    } else { skipped++; console.log("  SKIP  no second partner verified in this session's track (positive control)"); }
  });
}

console.log("\nD. POOL TITLE GATE ON REAL DATA (222) — rolled back");
const camp = await one(
  `select id, vertical_key from public.campaigns
    where status = 'open_to_mentors'
      and vertical_key <> 'general'
      and expires_at > now()
    order by expires_at
    limit 1`);
if (!camp) skipped++, console.log("  SKIP  no pool open to mentors in QA seed data");
else {
  const stranger = await one(
    `select c.user_id from public.mentor_credentials c
      where c.domain <> $1
        and not exists (select 1 from public.mentor_credentials x where x.user_id = c.user_id and x.domain = $1) limit 1`,
    [camp.vertical_key]);
  if (!stranger) skipped++, console.log("  SKIP  no partner verified only outside this pool's track");
  else await asRole("authenticated", stranger.user_id, async () => {
    const m = await raises("select public.mentor_accept_campaign($1,$2)", [camp.id, "probe outline for the title gate"]);
    ok(`a partner verified outside '${camp.vertical_key}' cannot accept that pool`, m?.startsWith("NOT_VERIFIED_IN_DOMAIN"), m ?? "it SUCCEEDED");
  });
}

/** Act as a signed-in person inside the CURRENT transaction, then step back to the owner role. */
async function actingAs(uid, fn) {
  return actingAsRole("authenticated", uid, fn);
}

/** Change identity within an already-rolled-back QA scenario. */
async function actingAsRole(role, uid, fn) {
  await c.query(`set local role ${role}`);
  await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(uid ? { sub: uid, role } : { role })]);
  await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
  await c.query("select set_config('request.jwt.claim.role', $1, true)", [role]);
  try { return await fn(); } finally { await c.query("reset role").catch(() => {}); }
}

console.log("\nE. 'WRONG TIME' LEARNS A SLOT; THE PARTNER-LANGUAGE CHECK IS INTERNAL (245) — rolled back");
ok("hyper_partner_language_fit is NOT executable by authenticated", !(await priv("authenticated", "public.hyper_partner_language_fit(uuid,uuid)")));
ok("hyper_partner_language_fit is NOT executable by anon", !(await priv("anon", "public.hyper_partner_language_fit(uuid,uuid)")));
ok("learner_schedule_preferences is NOT readable by anon",
  !(await one("select has_table_privilege('anon', 'public.learner_schedule_preferences', 'select') as v")).v);
const ws = await one(
  `select s.id::text as sid, m.user_id as uid
     from public.sessions s
     join public.role_memberships m on m.role = 'learner' and m.status = 'active'
    where s.status = 'scheduled' limit 1`);
if (!ws) skipped++, console.log("  SKIP  no scheduled session and learner in QA seed data");
else {
  await c.query("begin");
  try {
    const m = await raises(
      "insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action, reason) values ($1, 'session', $2, 'dismiss', 'wrong_time')",
      [ws.uid, ws.sid]);
    ok("a 'wrong_time' dismissal is accepted by the CHECK", m === null, m ?? "");
    const pref = await one("select count(*)::int as n from public.learner_schedule_preferences where user_id = $1", [ws.uid]);
    ok("…and records the slot the class runs in, for that learner", pref.n >= 1, `rows: ${pref.n}`);
    const bad = await raises(
      "insert into public.recommendation_feedback (user_id, entity_kind, entity_id, action, reason) values ($1, 'session', $2, 'open', 'wrong_time')",
      [ws.uid, ws.sid]);
    ok("a reason on anything but a dismissal is still refused", bad !== null, bad ?? "it was ACCEPTED");
    const own = await actingAs(ws.uid, () => one(
      "select count(*)::int as n, count(*) filter (where user_id = $1)::int as mine from public.learner_schedule_preferences", [ws.uid]));
    ok("the learner reads their own slot preference, and nobody else's", own.n >= 1 && own.n === own.mine, JSON.stringify(own));
  } finally {
    await c.query("rollback");
  }
}

console.log("\nF. PROMOTE INSIGHTS ON REAL ROLES AND QA DATA (246) — rolled back");
for (const fn of ["public.promote_joiner_paths(uuid)", "public.promote_pool_orders(uuid)", "public.promote_healthy_joins(uuid)"]) {
  ok(`${fn} is NOT executable by authenticated`, !(await priv("authenticated", fn)));
  ok(`${fn} is NOT executable by anon`, !(await priv("anon", fn)));
}
ok("promote_insights is NOT executable by anon", !(await priv("anon", "public.promote_insights(uuid)")));
ok("promote_insights IS executable by authenticated (it checks the organiser itself)", await priv("authenticated", "public.promote_insights(uuid)"));
for (const t of ["promotion_place_facts", "promotion_place_topics", "promotion_insight_settings"]) {
  const r = await one(
    `select has_table_privilege('authenticated', 'public.${t}', 'select') as a, has_table_privilege('anon', 'public.${t}', 'select') as n`);
  ok(`${t} is readable by neither authenticated nor anon`, !r.a && !r.n, JSON.stringify(r));
}
const ipool = await one(
  `select c.id, c.originator_id, c.vertical_key from public.campaigns c
    where c.status in ('gathering_learners', 'open_to_mentors') and c.vertical_key <> 'general' limit 1`);
const iadmin = await one(
  `select p.id from public.profiles p
     join public.role_memberships m on m.user_id = p.id and m.role = 'admin' and m.status = 'active'
    where p.is_internal and public.has_scope(p.id, 'platform') limit 1`);
const itopic = await one("select key from public.demand_topic_concepts where active and kind <> 'generic' order by key limit 1");
if (!ipool || !iadmin || !itopic) skipped++, console.log("  SKIP  needs a pool, a platform admin and a topic in QA");
else {
  // ⚠️  NOT STAFF. Staff are learners too (one person, many roles), and
  //     platform staff are MEANT to see insights — the first version of this
  //     check picked an internal admin as its "stranger" and failed for it.
  const outsiders = (await c.query(
    `select m.user_id from public.role_memberships m
      where m.role = 'learner' and m.status = 'active' and m.user_id <> $1
        and not exists (select 1 from public.campaign_members cm where cm.campaign_id = $2 and cm.user_id = m.user_id)
        and not exists (select 1 from public.campaigns cc where cc.id = $2 and cc.mentor_id = m.user_id)
        and not exists (select 1 from public.role_memberships a where a.user_id = m.user_id and a.role = 'admin' and a.status = 'active')
        and not public.has_scope(m.user_id, 'platform')
      limit 2`, [ipool.originator_id, ipool.id])).rows;
  const [joiner, stranger] = outsiders;
  await c.query("begin");
  try {
    // Everything below is undone by the rollback at the end.
    await c.query(
      `update public.feature_flags set rollout = 'all', learner_enabled = true, mentor_enabled = true, anonymous_enabled = true
        where key in ('enablePromoteChannels', 'enablePromoteInsights')`);
    const place = await one(
      `insert into public.promotion_channels (name, kind, url, vertical_tags, languages, approved_at)
       values ('QA probe place (246, rolled back)', 'telegram', $1, array[$2], '{}', now()) returning id`,
      [`https://t.me/qa246probe${Date.now()}`, ipool.vertical_key]);
    const saved = await actingAs(iadmin.id, () => one(
      "select public.promote_admin_save_place_facts($1, true, 20000, now() - interval '5 days', now(), null, array[$2], 'QA probe (rolled back)') as j",
      [place.id, itopic.key]));
    ok("staff save a place's facts on QA", saved?.j?.saved === true, JSON.stringify(saved?.j));
    const audited = await one(
      "select count(*)::int as n from public.audit_log where action = 'promotion.place_facts_saved' and entity_id = $1", [place.id]);
    ok("…and the save is audited", audited.n === 1, `rows: ${audited.n}`);
    const notStaff = await actingAs(ipool.originator_id, () => raises(
      "select public.promote_admin_save_place_facts($1, false, 1, null, null, null, '{}', 'not staff')", [place.id]));
    ok("an organiser cannot write a place's facts", notStaff?.startsWith("FORBIDDEN"), notStaff ?? "it SUCCEEDED");
    if (joiner) {
      await c.query(
        "insert into public.promotion_visits (campaign_id, channel_ref, visitor_id, visited_at) values ($1, $2, $3, now() - interval '1 hour')",
        [ipool.id, `ch_${place.id}`, joiner.user_id]);
      await c.query("insert into public.campaign_members (campaign_id, user_id, joined_at) values ($1, $2, now())", [ipool.id, joiner.user_id]);
    }
    const mine = await actingAs(ipool.originator_id, () => one("select public.promote_insights($1) as j", [ipool.id]));
    const row = mine?.j?.places?.find((p) => p.id === place.id);
    ok("the organiser sees the place with the facts staff recorded",
      row?.member_count === 20000 && row?.links_allowed === true && row?.topics?.includes(itopic.key), JSON.stringify(row)?.slice(0, 180));
    if (joiner) {
      const f = mine?.j?.funnel?.find((r) => r.ref === `ch_${place.id}`);
      ok("…and the join credited to that place", f?.joins === 1 && f?.visits === 1, JSON.stringify(f)?.slice(0, 180));
    } else skipped++, console.log("  SKIP  no learner outside this pool to join it");
    if (stranger) {
      const m = await actingAs(stranger.user_id, () => raises("select public.promote_insights($1)", [ipool.id]));
      ok("a learner who does not organise the pool is refused", m?.startsWith("FORBIDDEN"), m ?? "it SUCCEEDED");
    } else skipped++, console.log("  SKIP  no non-staff learner outside this pool");
    const asStaff = await actingAs(iadmin.id, () => one("select public.promote_insights($1) as j", [ipool.id]));
    ok("platform staff see any pool's insights, and may edit facts", asStaff?.j?.can_edit_facts === true, JSON.stringify(asStaff?.j?.can_edit_facts));
    const direct = await actingAs(ipool.originator_id, () => raises("select count(*) from public.promotion_place_facts"));
    ok("a direct read of the facts table is refused on real grants", direct?.includes("permission denied"), direct ?? "it was READABLE");
  } finally {
    await c.query("rollback");
  }
}

console.log("\nG. A PAID SEAT IS NEVER TAKEN BY WRITING A ROW (247) — rolled back");
const paid = await one(
  // A class with a seat LEFT (13 Oct): `limit 1` once picked a 3-seat class
  // that other QA runs had filled, so the positive control failed SESSION_FULL
  // — correct product behaviour, wrong fixture.
  `select s.id, s.mentor_id from public.sessions s
    where s.status in ('scheduled', 'confirmed') and s.scheduled_at > now() + interval '1 hour'
      and s.price_paise > 0 and s.visibility = 'public'
      and (select count(*) from public.session_participants p where p.session_id = s.id and p.seat_status <> 'released') < s.capacity
    order by s.scheduled_at limit 1`);
const buyer = paid && await one(
  `select m.user_id from public.role_memberships m
    where m.role = 'learner' and m.status = 'active' and m.user_id <> $1
      and not exists (select 1 from public.session_participants p where p.session_id = $2 and p.user_id = m.user_id)
      and not exists (select 1 from public.user_blocks b where (b.blocker_id = m.user_id and b.blocked_id = $1) or (b.blocker_id = $1 and b.blocked_id = m.user_id))
      -- An ORDINARY learner — the realistic attacker. Staff are learners too,
      -- and are allowed to see every class (the same mistake section F made).
      and not exists (select 1 from public.role_memberships a where a.user_id = m.user_id and a.role = 'admin' and a.status = 'active')
    limit 1`, [paid.mentor_id, paid.id]);
if (!paid || !buyer) skipped++, console.log("  SKIP  needs a future paid public class and a learner not in it");
else {
  // Each attempt is undone whether it succeeds or not, so an accepted insert
  // cannot make the next attempt fail for the wrong reason (duplicate key).
  const attempt = async (sql, p) => {
    await c.query("savepoint g");
    try { await c.query(sql, p); return null; }
    catch (e) { return e.message; }
    finally { await c.query("rollback to savepoint g"); }
  };
  await c.query("begin");
  try {
    const free = await actingAs(buyer.user_id, () => attempt(
      `insert into public.session_participants (session_id, user_id, seat_status, attended, enrolled_at)
       values ($1, $2, 'confirmed', false, now())`, [paid.id, buyer.user_id]));
    ok("a learner cannot write themselves a CONFIRMED seat on a paid class", free !== null, free ?? "it was ACCEPTED — a paid seat for free");
    const marked = await actingAs(buyer.user_id, () => attempt(
      `insert into public.session_participants (session_id, user_id, seat_status, attended, enrolled_at)
       values ($1, $2, 'reserved', true, now())`, [paid.id, buyer.user_id]));
    ok("a learner cannot write themselves a seat already marked attended", marked !== null, marked ?? "it was ACCEPTED");
    const reserved = await actingAs(buyer.user_id, () => attempt(
      `insert into public.session_participants (session_id, user_id, seat_status, attended, enrolled_at)
       values ($1, $2, 'reserved', false, now())`, [paid.id, buyer.user_id]));
    ok("…but may still reserve one (the app's own path), which payment then confirms", reserved === null, reserved ?? "");
  } finally {
    await c.query("rollback");
  }
}

console.log("\nH. A ROSTER CLASS IS CLOSED AT EVERY SEAT DOOR (248) — rolled back");
if (!paid || !buyer) skipped++, console.log("  SKIP  needs the class and learner from G");
else {
  await c.query("begin");
  try {
    // Make the paid class private for the length of this transaction only.
    await c.query("update public.sessions set visibility = 'roster' where id = $1", [paid.id]);
    const seen = await actingAs(buyer.user_id, () => one("select count(*)::int as n from public.sessions where id = $1", [paid.id]));
    ok("an outsider cannot see a roster class", seen.n === 0, `saw ${seen.n}`);
    const order = await actingAs(buyer.user_id, () => raises("select public.create_payment_order($1)", [paid.id]));
    ok("…cannot open a payment order for it", order?.startsWith("NOT_FOUND"), order ?? "an order was CREATED");
    const queue = await actingAs(buyer.user_id, () => raises("select public.join_waitlist($1)", [paid.id]));
    ok("…cannot join its waitlist", queue?.startsWith("NOT_FOUND"), queue ?? "it was JOINED");
    const lever = await actingAs(buyer.user_id, () => raises("select public.offer_next_waitlist_seat($1)", [paid.id]));
    ok("…and cannot advance its waitlist", lever?.startsWith("FORBIDDEN"), lever ?? "it was ALLOWED");
  } finally {
    await c.query("rollback");
  }
}

console.log("\nI. RECORDING RETENTION IS ADMIN-OWNED AND EXPIRY IS FAIL-CLOSED (301) — rolled back");
for (const table of ["recording_retention_settings", "recording_storage_cleanup_jobs"]) {
  const rights = await one(
    "select has_table_privilege('anon', $1, 'select') as anon, has_table_privilege('authenticated', $1, 'select') as authenticated",
    [`public.${table}`],
  );
  ok(`${table} is readable by neither anon nor authenticated`, !rights.anon && !rights.authenticated, JSON.stringify(rights));
}
const retentionAdminFn = "public.recording_retention_settings_for_admin()";
const retentionSetFn = "public.admin_set_recording_retention_settings(integer,text)";
const retentionQueueFn = "public.queue_expired_recording_storage_cleanup(integer)";
const retentionClaimFn = "public.claim_recording_storage_cleanup(integer)";
const retentionFinishFn = "public.finish_recording_storage_cleanup(uuid,uuid,boolean,text,integer)";
ok("recording retention settings read is not executable by anon", !(await priv("anon", retentionAdminFn)));
ok("recording retention settings update is not executable by anon", !(await priv("anon", retentionSetFn)));
ok("recording cleanup queue is service-only", !(await priv("anon", retentionQueueFn)) && !(await priv("authenticated", retentionQueueFn)) && await priv("service_role", retentionQueueFn));
ok("recording cleanup claim is service-only", !(await priv("anon", retentionClaimFn)) && !(await priv("authenticated", retentionClaimFn)) && await priv("service_role", retentionClaimFn));
ok("recording cleanup finish is service-only", !(await priv("anon", retentionFinishFn)) && !(await priv("authenticated", retentionFinishFn)) && await priv("service_role", retentionFinishFn));

const retentionAdmin = await one(
  `select p.id
     from public.profiles p
     join public.role_memberships m on m.user_id = p.id and m.role = 'admin' and m.status = 'active'
    where public.has_scope(p.id, 'platform')
    order by p.created_at
    limit 1`,
);
const retentionMentor = await one(
  `select m.user_id as mentor_id, 'general'::text as vertical_key
     from public.mentor_profiles m
     join public.profiles p on p.id = m.user_id
    where (
      select count(*)
        from public.sessions s
       where s.mentor_id = m.user_id
         and s.status in ('scheduled', 'confirmed', 'live')
    ) < public.concurrent_limit(m.user_id)
    order by m.user_id
    limit 1`,
);
const retentionLearner = retentionMentor && await one(
  `select m.user_id
     from public.role_memberships m
    where m.role = 'learner' and m.status = 'active' and m.user_id <> $1
      and not exists (
        select 1 from public.role_memberships a
         where a.user_id = m.user_id and a.role = 'admin' and a.status = 'active'
      )
    order by m.created_at
    limit 1`,
  [retentionMentor.mentor_id],
);
if (!retentionAdmin || !retentionMentor || !retentionLearner) {
  skipped++, console.log("  SKIP  needs a platform admin, a session mentor, and an ordinary learner in QA");
} else {
  await c.query("begin");
  try {
    // A fresh, free class and metadata-only upload. No object is ever sent to
    // Storage: this suite proves the database contract only and rolls back.
    const probeSession = await one(
      `insert into public.sessions
         (mentor_id, title, vertical_key, price_paise, mode, language,
          scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
       values ($1, 'QA retention probe (rolled back)', $2, 0, 'video', 'en',
               now() + interval '180 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled')
       returning id`,
      [retentionMentor.mentor_id, retentionMentor.vertical_key],
    );
    await c.query(
      "insert into public.session_participants (session_id, user_id, seat_status, attended) values ($1, $2, 'confirmed', true)",
      [probeSession.id, retentionLearner.user_id],
    );
    const probeUpload = await one(
      `insert into public.session_recording_uploads
         (session_id, uploaded_by, purpose, storage_path, content_type, size_bytes, status, uploaded_at)
       values ($1, $2, 'recording', $3, 'video/mp4', 1024, 'uploaded', now())
       returning id`,
      [probeSession.id, retentionMentor.mentor_id, `${probeSession.id}/recordings/${retentionMentor.mentor_id}/qa-retention-${Date.now()}.mp4`],
    );

    const nonAdmin = await actingAs(retentionLearner.user_id, () => raises(
      "select public.admin_set_recording_retention_settings(7, 'QA retention policy probe')",
    ));
    ok("an ordinary learner cannot change hosted recording retention", nonAdmin?.startsWith("FORBIDDEN"), nonAdmin ?? "it was ACCEPTED");

    const setSeven = await actingAs(retentionAdmin.id, () => one(
      "select public.admin_set_recording_retention_settings(7, 'QA retention policy probe') as j",
    ));
    ok("a platform admin can set hosted-recording retention", setSeven?.j?.retention_days === 7, JSON.stringify(setSeven?.j));

    // 365 comes from an old/browser caller, and must be ignored: the snapshot
    // has the administrator's policy instead.
    const published = await actingAs(retentionMentor.mentor_id, () => one(
      "select public.publish_recording_v2($1, $2, null, 365, '[]'::jsonb) as recording_id",
      [probeSession.id, probeUpload.id],
    ));
    const beforeChange = await one(
      `select retention_days_snapshot, available_until,
              available_until between now() + interval '6 days 23 hours'
                                  and now() + interval '7 days 1 hour' as about_seven_days
         from public.session_recordings where id = $1`,
      [published.recording_id],
    );
    ok("publication snapshots the admin policy instead of mentor/client days", beforeChange.retention_days_snapshot === 7 && beforeChange.about_seven_days === true, JSON.stringify(beforeChange));

    await actingAs(retentionAdmin.id, () => one(
      "select public.admin_set_recording_retention_settings(1, 'QA prove future publications only') as j",
    ));
    const afterChange = await one(
      "select retention_days_snapshot, available_until from public.session_recordings where id = $1",
      [published.recording_id],
    );
    ok("a policy edit does not shorten an existing recording", afterChange.retention_days_snapshot === 7 && String(afterChange.available_until) === String(beforeChange.available_until), JSON.stringify(afterChange));

    // Make only this fresh fixture extremely old, so it wins the bounded queue
    // without touching real QA rows. New playback/download issuance is closed
    // before the async worker removes the object.
    await c.query("update public.session_recordings set available_until = now() - interval '100 years' where id = $1", [published.recording_id]);
    const expiredPlayback = await actingAs(retentionLearner.user_id, () => one(
      "select count(*)::int as n from public.recording_for_playback_v2($1)", [probeSession.id],
    ));
    // This predicate is intentionally private: a server download route calls
    // it after authenticating its learner, rather than letting a browser
    // enumerate recording eligibility directly.
    const expiredDownload = await actingAsRole("service_role", null, () => one(
      "select public.recording_download_playback_eligible($1, $2) as eligible",
      [published.recording_id, retentionLearner.user_id],
    ));
    ok("expiry blocks new playback and download access before cleanup", expiredPlayback.n === 0 && expiredDownload.eligible === false, JSON.stringify({ expiredPlayback, expiredDownload }));

    // 307: deleting the bytes is a separate, irreversible switch that ships
    // OFF. Off, nothing is queued; then switch it on inside this rolled-back
    // transaction (QA's real flags are untouched) to prove the worker path.
    const queuedWhileOff = await actingAsRole("service_role", null, () => one("select public.queue_expired_recording_storage_cleanup(1) as n"));
    const jobsWhileOff = await one("select count(*)::int as n from public.recording_storage_cleanup_jobs where recording_id = $1", [published.recording_id]);
    ok("with the deletion switch off, an expired recording is not queued for deletion (307)", jobsWhileOff.n === 0, JSON.stringify({ queuedWhileOff, jobsWhileOff }));
    await c.query("update public.feature_flags set rollout = 'all' where key in ('enableRecordings', 'enableRecordingStorageRetentionCleanup')");
    await actingAsRole("service_role", null, () => one("select public.queue_expired_recording_storage_cleanup(1) as n"));
    await c.query(
      "update public.recording_storage_cleanup_jobs set available_at = now() - interval '100 years' where recording_id = $1",
      [published.recording_id],
    );
    const claimed = await actingAsRole("service_role", null, () => one("select * from public.claim_recording_storage_cleanup(1)"));
    ok("the service claims only the expired probe object", claimed?.storage_path?.includes("qa-retention-") === true, JSON.stringify(claimed));
    if (claimed?.job_id && claimed?.lock_token) {
      await actingAsRole("service_role", null, () => one(
        "select public.finish_recording_storage_cleanup($1, $2, true, null, 60)",
        [claimed.job_id, claimed.lock_token],
      ));
      const cleaned = await one(
        `select r.storage_deleted_at is not null as storage_marked_deleted,
                coalesce(bool_and(j.status = 'deleted'), false) as every_job_deleted
           from public.session_recordings r
           left join public.recording_storage_cleanup_jobs j on j.recording_id = r.id
          where r.id = $1
          group by r.id, r.storage_deleted_at`,
        [published.recording_id],
      );
      ok("storage metadata is marked deleted only after its job completes", cleaned.storage_marked_deleted === true && cleaned.every_job_deleted === true, JSON.stringify(cleaned));
    }
  } finally {
    await c.query("rollback");
  }
}

const DATA_SCENARIOS = 8;
console.log(`\n${fail === 0 ? "ALL PASS" : "FAILURES"} — ${pass} passed, ${fail} failed, ${skipped} scenario(s) skipped for lack of seed data`);
await c.end();
// Every data scenario skipped means nothing meaningful ran: that is not a pass.
if (fail === 0 && skipped >= DATA_SCENARIOS) {
  console.error(`✗ ${skipped} of ${DATA_SCENARIOS} data scenarios had no seed rows to run on. This is not a pass.`);
  process.exit(3);
}
process.exit(fail === 0 ? 0 : 1);
