#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  REAL CONCURRENCY, AGAINST REAL POSTGRES, ON SEPARATE CONNECTIONS
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  THIS IS THE CLASS OF TEST THIS REPOSITORY HAS NEVER BEEN ABLE TO RUN.
 *      CLAUDE.md records the limitation plainly: "PGlite is single-connection
 *      so concurrency races are reasoned rather than demonstrated." The mock
 *      is worse — one JavaScript thread, so two "parallel" callers are
 *      strictly sequential and every race passes.
 *
 *      A connected Supabase project over the IPv4 pooler gives genuinely
 *      independent sessions. Races that could only be argued about can now
 *      be observed.
 *
 *  Each scenario opens N connections, holds them at a barrier, and releases
 *  them together. A scenario PASSES when the invariant holds — not when a
 *  particular caller wins, which is timing-dependent and not the point.
 *
 *  Everything runs inside transactions that are rolled back, except where a
 *  scenario must observe committed state; those clean up after themselves.
 *
 *  Usage: node scripts/probe-concurrency-supabase.mjs --url "postgresql://…"
 */
import dns from "node:dns";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

/** `.env.local`, read the way scripts/migrate-pg.mjs reads it (`\$` unescaped). */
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

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const URL_ = argOf("url", process.env.SUPABASE_DB_URL_QA ?? envLocal().SUPABASE_DB_URL_QA);
if (!URL_) { console.error("\n  Pass --url or set SUPABASE_DB_URL_QA\n"); process.exit(1); }

/*
 * ⚠️  THE DIRECT HOST IS IPv6-ONLY (see migrate-pg.mjs). Node's getaddrinfo
 *     drops AAAA records on a machine without a configured IPv6 address, so
 *     the host is resolved with dns.resolve6 and connected by literal, keeping
 *     the hostname for TLS. Resolved once, used for every connection.
 */
const target = await (async () => {
  const u = new URL(URL_);
  const base = {
    user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    database: u.pathname.replace(/^\//, "") || "postgres", port: Number(u.port || 5432),
  };
  if (/^[\d.]+$/.test(u.hostname) || u.hostname.includes(":")) return { ...base, host: u.hostname, ssl: { rejectUnauthorized: false } };
  try {
    const [v6] = await dns.promises.resolve6(u.hostname);
    if (v6) return { ...base, host: v6, ssl: { rejectUnauthorized: false, servername: u.hostname } };
  } catch { /* no AAAA: an ordinary IPv4 host, e.g. the pooler */ }
  return { ...base, host: u.hostname, ssl: { rejectUnauthorized: false } };
})();

const results = [];
function record(name, passed, detail) {
  results.push({ name, status: passed ? "PASS" : "FAIL", detail });
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}`);
  if (detail) console.log(`        ${detail}`);
}
/** A scenario that could not be RUN. Reported as a skip, never counted as a pass (F-05). */
function skip(name, why) {
  results.push({ name, status: "SKIP", detail: why });
  console.log(`  SKIP  ${name}`);
  console.log(`        ${why}`);
}

async function open(n) {
  const cs = [];
  for (let i = 0; i < n; i += 1) {
    const c = new pg.Client({ ...target, connectionTimeoutMillis: 30_000, query_timeout: 60_000 });
    c.on("error", () => {});
    try {
      await c.connect();
    } catch (e) {
      // Never retry a refused password: failed logins count toward an IP ban.
      if (e.code === "28P01") { console.error("\n  Password refused (28P01). Not retrying.\n"); process.exit(2); }
      throw e;
    }
    cs.push(c);
  }
  return cs;
}
const closeAll = async (cs) => { for (const c of cs) { try { await c.end(); } catch { /* gone */ } } };

const MENTOR = "cccccccc-0000-0000-0000-00000000c001";
const SETUP = `
  insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
  values ('${MENTOR}','00000000-0000-0000-0000-000000000000','authenticated','authenticated',
          'concurrency-probe@fixture.invalid', now(), now())
  on conflict (id) do nothing;
  /*
   * ⚠️  "do update", NOT "do nothing". Inserting into auth.users fires
   *     handle_new_user(), which creates a profiles row carrying nothing
   *     but the id — so "do nothing" leaves this fixture with a NULL
   *     username, which is the exact defect class this repo tracks (every
   *     person-picker resolves by username, so such a person is findable by
   *     nobody). The fixture loader had the same bug and it cost all 17
   *     seeded people their names.
   *
   *     (No backticks in this comment: it sits INSIDE a JS template literal,
   *     and a backtick here ended the string — the probe was a SyntaxError
   *     and could not run at all until 3 Oct 2026.)
   */
  insert into public.profiles (id, full_name, username)
  values ('${MENTOR}','Concurrency Probe','concurrencyprobe')
  on conflict (id) do update
    set full_name = excluded.full_name, username = excluded.username;
`;

// ── 1. Two sweeps cannot both claim one payout ────────────────────────────
async function payoutClaimRace() {
  const name = "two concurrent sweeps claim one payout exactly once";
  const [setup, a, b] = await open(3);
  const payoutId = "cccccccc-0000-0000-0000-0000000000f9";
  try {
    await setup.query(SETUP);
    await setup.query(`delete from public.payouts where id = $1`, [payoutId]);
    await setup.query(
      `insert into public.payouts (id, mentor_id, amount_paise, status, attempts, max_attempts,
                                   failure_reason, next_retry_at, created_at)
       values ($1, $2, 50000, 'failed', 0, 3, 'probe', null, now() - interval '1 day')`,
      [payoutId, MENTOR]
    );

    /*
     * Both transactions BEGIN, then both call the claim at the same moment.
     * `for update skip locked` is what must make them disjoint: the loser
     * skips the locked row rather than blocking on it.
     */
    await a.query("begin");
    await b.query("begin");
    const [ra, rb] = await Promise.all([
      a.query(`select public.claim_payouts_for_retry() as r`),
      b.query(`select public.claim_payouts_for_retry() as r`),
    ]);
    await a.query("commit");
    await b.query("commit");

    const got = (res) => (res.rows[0].r ?? []).filter((p) => p.id === payoutId && !p.exhausted).length;
    const total = got(ra) + got(rb);
    record(name, total === 1, `connection A claimed ${got(ra)}, connection B claimed ${got(rb)} (must total 1)`);

    await setup.query(`delete from public.payouts where id = $1`, [payoutId]);
  } catch (e) {
    record(name, false, `threw: ${e.message}`);
  } finally {
    await closeAll([setup, a, b]);
  }
}

// ── 2. Seat capacity cannot be oversold by simultaneous buyers ────────────
async function lastSeatRace() {
  const name = "the last seat cannot be sold twice";
  const conns = await open(5);
  try {
    const seats = await conns[0].query(`
      select s.id, s.capacity, count(p.user_id)::int as taken
        from public.sessions s
        left join public.session_participants p on p.session_id = s.id
       group by s.id, s.capacity
      having s.capacity - count(p.user_id) between 1 and 3
       limit 1`);
    if (seats.rows.length === 0) {
      record(name, true, "skipped: no session with a small number of free seats in the fixtures");
      return;
    }
    const { id, capacity } = seats.rows[0];

    /*
     * Four buyers race for the remaining seats. The invariant is not "three
     * lose" — it is that the table never exceeds capacity, which is what
     * overselling would mean in the product.
     */
    const buyers = conns.slice(1);
    await Promise.all(buyers.map(async (c, i) => {
      const uid = `cccccccc-0000-0000-0000-00000000d0${i}`;
      try {
        await c.query(`insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
                       values ($1,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',$2, now(), now())
                       on conflict (id) do nothing`, [uid, `race${i}@fixture.invalid`]);
        await c.query(`insert into public.profiles (id, full_name, username) values ($1,$2,$3)
                       on conflict (id) do nothing`, [uid, `Racer ${i}`, `racer${i}`]);
        await c.query(`insert into public.session_participants (session_id, user_id, status)
                       values ($1, $2, 'confirmed') on conflict do nothing`, [id, uid]);
      } catch { /* a refusal here is a correct outcome, not a failure */ }
    }));

    const after = await conns[0].query(
      `select count(*)::int as n from public.session_participants where session_id = $1`, [id]
    );
    record(name, after.rows[0].n <= capacity,
      `capacity ${capacity}, participants after 4 simultaneous joins: ${after.rows[0].n}`);

    await conns[0].query(
      `delete from public.session_participants
        where session_id = $1 and user_id::text like 'cccccccc-0000-0000-0000-00000000d0%'`, [id]
    );
  } catch (e) {
    record(name, false, `threw: ${e.message}`);
  } finally {
    await closeAll(conns);
  }
}

// ── 2b. One seat, four eligible buyers, the app's real path ───────────────
/*
 * ⚠️  ADDED 7 OCT (external review F-05) — AND IT REPLACES 2 IN THE RUN.
 *     `lastSeatRace` above could not fail:
 *
 *     · it wrote as the superuser, into a column named `status` that does
 *       not exist, inside a catch that called every error "a refusal here is
 *       a correct outcome" — so four failed inserts PASSED;
 *     · it took whatever seeded class had 1–3 free seats, so "four buyers,
 *       one seat" was rarely the race it ran;
 *     · and with no such class it reported "skipped" as a PASS.
 *
 *     It is kept, unrun, so the reasoning stays next to the code.
 *
 *     Here: a class with exactly ONE seat is created for the run. Four
 *     eligible learners, each signed in as themselves (role `authenticated`
 *     and their own JWT claim), take a seat the way the app does — their
 *     own insert under `participants_self_enrol` (247), with
 *     `trg_enforce_session_capacity` (108) the only arbiter. They are held
 *     at a barrier, released together, and each commits on its own (waiting
 *     for all four before committing would deadlock behind the row lock).
 *
 *     PASS only if exactly one commits, the other three are refused with
 *     SESSION_FULL — any OTHER error fails the scenario, since an RLS or
 *     fixture error would make "three lost" meaningless — and the roster
 *     ends with one seat. If the race cannot be set up, that is a SKIP,
 *     reported as one.
 */
const BUYERS = ["cccccccc-0000-4000-8000-00000000d001", "cccccccc-0000-4000-8000-00000000d002",
                "cccccccc-0000-4000-8000-00000000d003", "cccccccc-0000-4000-8000-00000000d004"];
async function oneSeatFourBuyers() {
  const name = "one seat, four eligible buyers at once: exactly one gets it";
  const conns = await open(5);
  const [setup, ...buyers] = conns;
  let sessionId = null;
  try {
    // A real, active partner from the seed, and one of their classes to copy track and settings from.
    const host = await setup.query(`
      select s.mentor_id, s.vertical_key, s.mode, s.language, s.timezone
        from public.sessions s
        join public.role_memberships rm on rm.user_id = s.mentor_id and rm.role = 'mentor' and rm.status = 'active'
        join public.verticals v on v.key = s.vertical_key and v.enabled
       where s.visibility = 'public'
         -- 030's commitment limit: a partner already at it cannot be given the probe class
         and (select count(*) from public.sessions x
               where x.mentor_id = s.mentor_id and x.status in ('scheduled', 'confirmed', 'live')) < public.concurrent_limit(s.mentor_id)
       order by s.created_at limit 1`);
    if (host.rows.length === 0) { skip(name, "every active partner with a public class is at their active-class limit, so no probe class can be created"); return; }
    const h = host.rows[0];

    for (const [i, uid] of BUYERS.entries()) {
      await setup.query(`insert into auth.users (id, instance_id, aud, role, email, created_at, updated_at)
                         values ($1,'00000000-0000-0000-0000-000000000000','authenticated','authenticated',$2, now(), now())
                         on conflict (id) do nothing`, [uid, `seat-race-${i + 1}@fixture.invalid`]);
      await setup.query(`insert into public.profiles (id, full_name, username) values ($1,$2,$3)
                         on conflict (id) do update set full_name = excluded.full_name, username = excluded.username`,
                        [uid, `Seat Race Buyer ${i + 1}`, `seatracebuyer${i + 1}`]);
      await setup.query(`insert into public.role_memberships (user_id, role, status) values ($1, 'learner', 'active')
                         on conflict (user_id, role) do update set status = 'active'`, [uid]);
    }

    // Far ahead, at a minute particular to this run, so it clashes with nothing the partner teaches.
    const minutes = 200 * 24 * 60 + (process.pid % 997) * 7;
    const created = await setup.query(
      `insert into public.sessions (mentor_id, title, vertical_key, price_paise, mode, language, scheduled_at,
                                    duration_minutes, timezone, floor_learners, capacity, status, visibility)
       values ($1, 'Concurrency probe — one seat', $2, 0, $3, $4, now() + make_interval(mins => $5), 30, $6, 1, 1, 'scheduled', 'public')
       returning id`, [h.mentor_id, h.vertical_key, h.mode, h.language, minutes, h.timezone]);
    sessionId = created.rows[0].id;

    // Each buyer: its own transaction and identity — then the barrier.
    for (const [i, c] of buyers.entries()) {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: BUYERS[i], role: "authenticated" })]);
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [BUYERS[i]]);
    }
    const outcomes = await Promise.all(buyers.map(async (c, i) => {
      try {
        await c.query(`insert into public.session_participants (session_id, user_id, seat_status, attended, enrolled_at)
                       values ($1, $2, 'confirmed', false, now())`, [sessionId, BUYERS[i]]);
        await c.query("commit");
        return "seat";
      } catch (e) {
        await c.query("rollback").catch(() => {});
        return /SESSION_FULL/.test(e.message) ? "full" : `error ${e.code ?? ""} ${String(e.message).slice(0, 80)}`;
      }
    }));

    const roster = await setup.query(
      `select count(*)::int n from public.session_participants where session_id = $1 and seat_status in ('reserved','confirmed')`, [sessionId]);
    const seats = outcomes.filter((o) => o === "seat").length;
    const full = outcomes.filter((o) => o === "full").length;
    const other = outcomes.filter((o) => o !== "seat" && o !== "full");
    record(name, seats === 1 && full === 3 && other.length === 0 && roster.rows[0].n === 1,
      `capacity 1; outcomes: ${outcomes.join(" | ")}; seats held after: ${roster.rows[0].n}`);
  } catch (e) {
    record(name, false, `threw: ${String(e.message).slice(0, 140)}`);
  } finally {
    if (sessionId) {
      await setup.query(`delete from public.session_participants where session_id = $1`, [sessionId]).catch(() => {});
      await setup.query(`delete from public.sessions where id = $1`, [sessionId])
        .catch(() => setup.query(`update public.sessions set status = 'cancelled' where id = $1`, [sessionId]).catch(() => {}));
    }
    await closeAll(conns);
  }
}

// ── 3. One external event id can only be recorded once ────────────────────
async function webhookIdempotencyRace() {
  const name = "the same gateway event recorded twice lands once";
  const conns = await open(4);
  try {
    /*
     * ⚠️  THE COLUMN IS `external_event_id`, NOT `gateway_event_id`.
     *
     *     The first version of this probe guessed the name, the insert threw
     *     "column does not exist", and the catch below reported the scenario
     *     as PASSED-because-skipped. That is the same vacuous-check failure
     *     this session already found twice — an assertion that cannot fail is
     *     reported as evidence. A wrong column name is a fault in the PROBE
     *     and must fail the probe, not excuse it.
     */
    /*
     * ⚠️  NOTHING IS DELETED HERE. `payment_events` is APPEND-ONLY, enforced
     *     by a trigger that raises "FORBIDDEN: payment events are
     *     append-only" — which is exactly right for a money ledger, and
     *     which this probe's first version tripped over while trying to tidy
     *     up after itself.
     *
     *     So each run uses a fresh event id instead. The row it leaves
     *     behind is a genuine record of a genuine write, which is what an
     *     append-only ledger is for.
     */
    const eventId = `evt_concurrency_probe_${process.pid}_${Date.now()}`;

    /*
     * Rule 2: every money mutation is idempotent, keyed by an external event
     * id. Razorpay retries webhooks, and two retries can arrive together —
     * so the guarantee has to be the unique constraint
     * (`payment_events_external_event_id_key`), not caller discipline.
     */
    const attempts = await Promise.all(conns.map((c) =>
      c.query(
        `insert into public.payment_events
           (external_event_id, gateway, event_type, signature_valid, payload)
         values ($1,'razorpay','payment.captured',true,'{}'::jsonb)
         on conflict (external_event_id) do nothing`, [eventId]
      ).then((r) => r.rowCount).catch(() => 0)
    ));

    const after = await conns[0].query(
      `select count(*)::int as n from public.payment_events where external_event_id = $1`, [eventId]
    );
    const inserted = attempts.reduce((a, b) => a + b, 0);
    record(name, after.rows[0].n === 1 && inserted === 1,
      `${conns.length} simultaneous inserts, ${inserted} succeeded, ${after.rows[0].n} row(s) exist`);

  } catch (e) {
    record(name, false, `threw: ${String(e.message).slice(0, 110)}`);
  } finally {
    await closeAll(conns);
  }
}

// ── 4. A phone OTP challenge can only be consumed once ────────────────────
async function otpSingleUseRace() {
  const name = "one phone OTP challenge is consumed by exactly one caller";
  const conns = await open(4);
  try {
    const phone = "+919999000111";
    const hash = "concurrency-probe-hash";
    await conns[0].query(`delete from public.phone_signin_challenges where phone = $1`, [phone]);
    await conns[0].query(
      `insert into public.phone_signin_challenges (phone, code_hash, expires_at)
       values ($1, $2, now() + interval '10 minutes')`, [phone, hash]
    );

    const outcomes = await Promise.all(conns.map((c) =>
      c.query(`select public.complete_phone_signin($1,$2) as r`, [phone, hash])
        .then(() => "accepted").catch((e) => (e.message.includes("OTP_NOT_FOUND") ? "refused" : `err:${e.code}`))
    ));
    const accepted = outcomes.filter((o) => o === "accepted").length;
    record(name, accepted === 1,
      `${conns.length} simultaneous verifications, ${accepted} accepted (must be 1): ${outcomes.join(", ")}`);

    await conns[0].query(`delete from public.phone_signin_challenges where phone = $1`, [phone]);
  } catch (e) {
    record(name, false, `threw: ${e.message}`);
  } finally {
    await closeAll(conns);
  }
}

console.log("\n  REAL-CONCURRENCY PROBE — separate connections to Supabase\n");
await payoutClaimRace();
// 7 Oct (F-05): the vacuous `lastSeatRace` is no longer run; see 2b.
void lastSeatRace;
await oneSeatFourBuyers();
await webhookIdempotencyRace();
await otpSingleUseRace();

const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\n  ${count("PASS")} passed, ${count("FAIL")} failed, ${count("SKIP")} skipped (not run — not a pass) of ${results.length} scenario(s)\n`);
// A skip is not a pass, so it does not exit 0 either.
process.exitCode = count("FAIL") ? 1 : count("SKIP") ? 2 : 0;
