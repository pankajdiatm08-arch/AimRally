#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  CAN A SIGNED-IN STRANGER READ SOMEBODY ELSE'S RECORD?
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  Migrations 205 and 206 closed the ANONYMOUS door on the money and
 *  cross-tenant helpers. Both recorded the same outstanding work, in the same
 *  words: those helpers still carry **no in-body authorization**, so a
 *  signed-in person can call them about a record that is not theirs.
 *
 *  ⚠️  THIS PROBE EXISTS BECAUSE I WAS ABOUT TO GUESS. The obvious next move
 *      was to add `auth.uid()` checks to all ~30 of them. That is a large
 *      behaviour change across money, cohorts and credentials, justified by
 *      reading signatures rather than by evidence — and several of them are
 *      legitimately about other people (a public partner's profile, a shared
 *      cohort's session list). Tightening those would break the product to
 *      fix a leak that was not there.
 *
 *      So: call each one AS A SIGNED-IN STRANGER, with a real id belonging to
 *      somebody else, and see what comes back.
 *
 *  ⚠️  `auth.uid()` IS SET THE WAY SUPABASE SETS IT. Postgres roles alone are
 *      not enough — `set local role authenticated` makes you *a* signed-in
 *      caller, not a *particular* one. Supabase's `auth.uid()` reads the JWT
 *      claim, so this sets `request.jwt.claims` too. Without it every
 *      `auth.uid()` reads NULL and the whole run is vacuous — the same
 *      failure mode as the "every foreign key validates" check that examined
 *      no rows.
 *
 *  ⚠️  AN INCONCLUSIVE RESULT IS NOT A PASS. Argument types come from
 *      `pg_proc`, not from guesses: a bare `$1` arrives as `unknown` and
 *      resolves to "function does not exist", which the first version of this
 *      probe filed as inconclusive for seven cases — seven holes in the
 *      evidence, reported as if they were merely untested. The run exits
 *      non-zero if anything is still inconclusive.
 *
 *  Every call runs inside a transaction that is ALWAYS rolled back.
 *
 *  Usage: node scripts/probe-cross-tenant-reads.mjs --url "postgresql://…"
 */
import pg from "pg";

const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const URL_ = argOf("url", process.env.SUPABASE_DB_URL_QA);
if (!URL_) { console.error("\n  Pass --url or set SUPABASE_DB_URL_QA\n"); process.exit(1); }

const client = new pg.Client({
  connectionString: URL_, ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 30_000, query_timeout: 30_000,
});
client.on("error", () => {});
await client.connect();
await client.query("set statement_timeout = 8000");

/**
 * A fixture lookup that tolerates a table this probe does not know about.
 * The RELATION name is a guess; the FUNCTION names are not. A missing table
 * should cost that one case, not abort the run — `cohort_space_posts` is a
 * function, and the rows it reads live under a different table name.
 */
const one = async (sql) => {
  try { return (await client.query(sql)).rows[0] ?? null; }
  catch { return null; }
};

/** Two real people who share nothing. */
const people = (await client.query(`
  select id, username from public.profiles
   where username is not null order by username limit 2`)).rows;
if (people.length < 2) { console.error("\n  need two seeded profiles\n"); process.exit(1); }
const [caller, victim] = people;

const order = await one(`select id from public.payment_orders limit 1`);
const cohort = await one(`select id from public.cohorts limit 1`);
const session = await one(`select id from public.sessions limit 1`);
const post = await one(`select id from public.cohort_space_posts limit 1`);

console.log(`\n  caller: ${caller.username}   victim: ${victim.username}`);
console.log(`  order: ${order ? "yes" : "none"}  cohort: ${cohort ? "yes" : "none"}  session: ${session ? "yes" : "none"}  post: ${post ? "yes" : "none"}\n`);

/**
 * Signatures are REAL — taken from `pg_get_function_identity_arguments`, not
 * assumed. `text` arguments are passed as text, uuids as uuid.
 */
const CASES = [
  { fn: "credentials_of", params: [[victim.id, "uuid"]], about: "another person's credentials" },
  { fn: "learner_activity_band", params: [[victim.id, "uuid"]], about: "another person's activity level" },
  { fn: "deletion_blockers", params: [[victim.id, "uuid"]], about: "another person's account state" },
  { fn: "mentor_reliability", params: [[victim.id, "uuid"]], about: "a partner's reliability record" },
  { fn: "mentor_domain_evidence", params: [[victim.id, "uuid"]], about: "a partner's domain evidence" },
  order && { fn: "payout_eligibility", params: [[order.id, "uuid"]], about: "another order's payout eligibility" },
  order && { fn: "compute_refund", params: [[order.id, "uuid"], ["learner_cancelled", "text"]], about: "another learner's refund amount" },
  order && { fn: "refund_breakdown", params: [[order.id, "uuid"], [1000, "integer"], ["learner_cancelled", "text"]], about: "another learner's refund breakdown" },
  cohort && { fn: "cohort_refundable_orders", params: [[cohort.id, "uuid"]], about: "a cohort's refundable orders" },
  cohort && { fn: "cohort_space_notes", params: [[cohort.id, "uuid"]], about: "a cohort's private notes" },
  cohort && { fn: "cohort_space_posts", params: [[cohort.id, "uuid"]], about: "a cohort's private posts" },
  cohort && { fn: "cohort_session_list", params: [[cohort.id, "uuid"]], about: "a cohort's session list" },
  post && { fn: "cohort_space_replies", params: [[post.id, "uuid"]], about: "replies on a cohort post" },
  session && { fn: "seat_paid_by", params: [[session.id, "uuid"], [victim.id, "uuid"]], about: "whether someone paid for a seat" },
  session && { fn: "can_start_recording", params: [[session.id, "uuid"]], about: "recording permission on a class" },
].filter(Boolean);

/**
 * ⚠️  DECIDED, NOT LEAKING — and named here so the probe stops crying wolf.
 *
 *     209 looked at both of these and wrote the decision down. Reporting
 *     them as CONFIRMED leaks on every run made this probe permanently red,
 *     and a probe that is always red is one nobody reads — which is how a
 *     real leak would slip through beside them. They are listed as
 *     "accepted", with the migration that decided it, and do not fail the
 *     run. Anything NOT on this list that returns data still does.
 *
 *     (Reading 209's reason for `credentials_of` is also what found 226: the
 *     decision "public" was right, but the body predated revocation and
 *     showed withdrawn credentials. Accepted means "this exposure is
 *     intended", never "do not look at this function again".)
 */
const ACCEPTED = new Map([
  ["credentials_of", "209: composes the public partner profile by design (live credentials only since 226)"],
  ["refund_breakdown", "209: fee arithmetic over an order id — no name, amount paid or personal detail"],
]);

const leaks = [], safe = [], unknown = [], accepted = [];
const claims = JSON.stringify({ sub: caller.id, role: "authenticated" });

for (const c of CASES) {
  const holes = c.params.map(([, t], i) => `$${i + 1}::${t}`).join(", ");
  const values = c.params.map(([v]) => v);
  try {
    await client.query("begin");
    await client.query("set local role authenticated");
    await client.query(`set local request.jwt.claims = '${claims}'`);

    const res = await client.query(`select public."${c.fn}"(${holes}) as r`, values);
    const value = res.rows[0]?.r;
    const empty =
      value === null || value === undefined || value === false ||
      (Array.isArray(value) && value.length === 0) ||
      (typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).length === 0);

    if (empty) {
      safe.push({ ...c, why: "returned nothing" });
      console.log(`  safe   ${c.fn.padEnd(28)} returned nothing`);
    } else if (ACCEPTED.has(c.fn)) {
      accepted.push({ ...c, why: ACCEPTED.get(c.fn) });
      console.log(`  accept ${c.fn.padEnd(28)} ${ACCEPTED.get(c.fn)}`);
    } else {
      const preview = JSON.stringify(value).slice(0, 96);
      leaks.push({ ...c, preview });
      console.log(`  LEAK   ${c.fn.padEnd(28)} ${c.about}\n         -> ${preview}`);
    }
  } catch (e) {
    const msg = String(e?.message ?? e ?? "unknown error");
    // A refusal IS the guard working. A bad call is a fault in the PROBE.
    const refused = /denied|FORBIDDEN|UNAUTHORIZED|NOT_FOUND|NOT_A_|require|scope|not permitted/i.test(msg);
    if (refused) {
      safe.push({ ...c, why: msg.slice(0, 70) });
      console.log(`  safe   ${c.fn.padEnd(28)} refused (${msg.slice(0, 54)})`);
    } else {
      unknown.push({ ...c, err: msg.slice(0, 110) });
      console.log(`  ?      ${c.fn.padEnd(28)} ${msg.slice(0, 84)}`);
    }
  } finally {
    try { await client.query("rollback"); } catch { /* ignore */ }
  }
}

console.log(`\n  ${leaks.length} confirmed leak(s), ${safe.length} safe, ${accepted.length} accepted by decision, ${unknown.length} inconclusive\n`);
if (leaks.length) {
  console.log("  CONFIRMED — a signed-in stranger reads:");
  for (const l of leaks) console.log(`    ${l.fn.padEnd(28)} ${l.about}`);
}
if (unknown.length) {
  console.log("\n  INCONCLUSIVE — the probe could not call these, which is a hole in the evidence:");
  for (const u of unknown) console.log(`    ${u.fn}: ${u.err}`);
}

await client.end();
process.exitCode = leaks.length || unknown.length ? 1 : 0;
