/**
 * ═══════════════════════════════════════════════════════════════════════
 *  CALL EVERY FUNCTION. APPLYING A MIGRATION PROVES NOTHING ABOUT ITS BODY.
 * ═══════════════════════════════════════════════════════════════════════
 *  `create function` validates a plpgsql body SYNTACTICALLY and does not
 *  resolve the relations, columns or functions it references — deliberately,
 *  because a body may legitimately name objects created by a later
 *  migration. The consequence is blunt:
 *
 *      A FUNCTION CAN APPLY CLEANLY AND BE INCAPABLE OF EVER RUNNING.
 *
 *  That is not hypothetical. `feature_flags_for_current_user` — the single
 *  function the whole product reads flags through — shipped in migration 164
 *  with a self-referencing CTE and no `recursive`, raised 42P01 on every
 *  call, and survived 168 clean migration runs plus
 *  `npm run verify:migrations` without a murmur. Migration 169 fixes it.
 *  This test exists so the next one is found in seconds instead of in
 *  production.
 *
 *  ─── THE CLASSIFIER IS THE WHOLE DESIGN ────────────────────────────────
 *
 *  Most of these functions SHOULD refuse most callers. `require_scope`
 *  raises, security-definer guards raise, CHECK constraints reject. A test
 *  that flagged every exception would report ~400 "failures" and be
 *  switched off within a day. So errors are split by SQLSTATE:
 *
 *    STRUCTURAL — the function is broken and can never work:
 *      42P01 undefined_table      42703 undefined_column
 *      42883 undefined_function   42601 syntax_error
 *      42P02 undefined_parameter  42704 undefined_object
 *      42P17 invalid_object_definition
 *
 *    BEHAVIOURAL — the function worked and declined, which is correct:
 *      P0001 raise_exception      42501 insufficient_privilege
 *      23xxx integrity violations 22xxx data exceptions
 *      55P03 lock_not_available   any other business refusal
 *
 *  ⚠️  ONLY ZERO-ARGUMENT-CALLABLE FUNCTIONS ARE SWEPT.
 *
 *      A function whose arguments have no defaults cannot be invoked
 *      without inventing values, and invented values produce noise, not
 *      findings. Those are counted and reported as unswept rather than
 *      quietly skipped, so the coverage number is honest.
 *
 *  ⚠️  THIS MUTATES. Functions with side effects really do insert, update
 *      and sweep. That is fine and intended: the database is in-memory and
 *      discarded, and a function that cannot survive being called is
 *      exactly what is being looked for. Never point this at anything
 *      persistent.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

const service: SessionContext = { role: "service_role", userId: null };

const BOOT_MS = 240_000;

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE SWEEP RUNS AS SEVERAL PEOPLE, BECAUSE ONE WAS NOT ENOUGH
 * ═══════════════════════════════════════════════════════════════════════
 *  It used to run only as `service_role`, and that left TWO blind spots
 *  through which real deploy-blockers walked:
 *
 *  ⚠️  1. `auth.uid()` IS NULL FOR service_role, SO IDENTITY BRANCHES NEVER
 *         COMPILE.
 *
 *      plpgsql resolves a statement when that statement EXECUTES, not when
 *      the function is created. So a function shaped like
 *
 *          if v_uid is not null then
 *            <the broken statement>
 *          end if;
 *          return query <the fallback>;
 *
 *      sweeps perfectly clean unauthenticated and is broken for every real
 *      user. That is exactly `recommend_learning_feed_explore` (117): nine
 *      unqualified columns in a CTE reachable only once a learning context
 *      resolves, which needs a `auth.uid()`. `/search` threw for every
 *      signed-in learner while this sweep reported zero problems.
 *
 *  ⚠️  2. `require_scope(...)` REFUSES FIRST, SO THE BODY IS NEVER REACHED.
 *
 *      An admin function called without the scope raises its permission
 *      error before touching anything, and that is correctly classified as
 *      a business refusal. `admin_set_flag_rollout` (125) inserted an
 *      invalid `flag_audit.scope` and raised 23514 on every real call — the
 *      flag emergency stop was unreachable — and the sweep never got past
 *      the scope check to find out.
 *
 *  So each candidate is now called under every context below, and a
 *  structural error in ANY of them fails the run. The ids are LOOKED UP
 *  rather than hard-coded: hard-coding a persona id is what put an admin
 *  membership on Priya when the fixture claimed the same key.
 *
 *  ─── WHAT THIS FIXES, AND WHAT IT STILL CANNOT SEE ─────────────────────
 *
 *  Both claims below are MEASURED, by scripts that reintroduce the real
 *  defect and observe the outcome. Neither is reasoning.
 *
 *  ✔  Blind spot 1 is closed. `npm run verify:sweep` puts 171's ambiguity
 *     back on disk and asserts this sweep fails. It does:
 *
 *         BROKEN  recommend_learning_feed_explore @ learner
 *                 42702  column reference "kind" is ambiguous
 *
 *     Note `@ learner` — it is clean as service_role and broken as a real
 *     user, which is exactly the shape that hid for as long as 117 existed.
 *
 *  ✘  Blind spot 2 is NOT closed, and cannot be from here.
 *     `npm run verify:sweep-limit` reintroduces 125's defect and calls
 *     `admin_set_flag_rollout` as a genuine admin, two ways:
 *
 *         synthetic args   P0001  VALIDATION_FAILED: rollout must be
 *                                 none, listed or all
 *         valid args       23514  violates check constraint
 *                                 "flag_audit_scope_check"
 *
 *     The function's own input validation rejects invented values BEFORE
 *     the defective statement is reachable. No amount of argument synthesis
 *     gets past a whitelist of three strings, so this class needs a caller
 *     that knows what a valid argument looks like. That is an HTTP probe —
 *     `scripts/probe-self-edit-flag.mjs` — not this sweep.
 *
 *     Do not "fix" it by adding 23514 to STRUCTURAL. A CHECK violation is
 *     usually a caller supplying bad input, which is a business refusal;
 *     treating it as structural would fill this report with noise and train
 *     everyone to ignore it.
 * ═══════════════════════════════════════════════════════════════════════
 */
type Actor = { label: string; ctx: SessionContext };

/**
 * ⚠️  IDENTITY WITHOUT DATA STILL MISSES THE BUG. BOTH ARE REQUIRED.
 *
 *     Running as a learner was necessary and not sufficient. The 117 defect
 *     sits behind THREE conditions, not one:
 *
 *         if v_domain is null or v_explore_ok is false
 *            or v_pct <= 0 or v_pct >= 100 then
 *           <early return>
 *         end if;
 *         <the broken statement>
 *
 *     `v_domain` comes from `strict_learning_context_for_user(v_uid)`, which
 *     needs a resolvable learning focus. On a database seeded only with
 *     `SEED_PEOPLE`, the learner's `learner_profiles` row is bare — no
 *     `primary_vertical_key`, no level, no goal — so the function
 *     early-returns and the broken statement is never compiled.
 *
 *     Proved rather than assumed: `scripts/verify-sweep-catches.mjs`
 *     reintroduces the defect on disk and asserts the sweep fails. With
 *     identity alone it stayed GREEN. That is the check that made this
 *     comment necessary.
 *
 *     So the sweep loads the demo dataset. It costs a few thousand inserts
 *     at boot and buys branch coverage that no amount of argument synthesis
 *     can reach.
 */
beforeAll(async () => {
  /**
   * ⚠️  SET, BOOT, RESTORE — AND THE RESTORE IS NOT OPTIONAL.
   *
   *     `vitest.config.ts` points `MOCK_DATA_DIR` at `.vitest-mock-data`
   *     precisely so a test run cannot overwrite the shipped demo dataset
   *     (`persist.ts` says why: "a bad surprise when those files are the
   *     demo you are about to show someone"). Loading the real fixtures
   *     means pointing it back at `mock-data` — which re-arms that hazard
   *     for as long as the variable stays changed.
   *
   *     A first version set both variables and left them set. `process.env`
   *     is per-PROCESS, and vitest reuses a worker across files, so the
   *     change leaked into every test file that ran afterwards in the same
   *     worker: `browser.test.ts` failed in the full run and passed alone,
   *     and `mock-data/feature_flags.csv` was written to during the run.
   *     (That write turned out benign — it added the row the mock seed
   *     declares, and toggled nothing — but the mechanism was one
   *     persisting test away from corrupting the demo.)
   *
   *     `boot()` reads `PGLITE_SEED_CSV` and the loader resolves
   *     `MOCK_DATA_DIR` per call, and both happen during the boot. So the
   *     window only needs to be open until `pglite()` resolves, and the
   *     `finally` closes it whether the boot succeeds or throws.
   */
  const previousSeed = process.env.PGLITE_SEED_CSV;
  const previousDir = process.env.MOCK_DATA_DIR;
  const previousReadOnly = process.env.MOCK_DATA_READONLY;
  process.env.PGLITE_SEED_CSV = "1";
  process.env.MOCK_DATA_DIR = "mock-data";
  /**
   * ⚠️  THE WINDOW ABOVE WAS NARROW AND STILL LEAKED A WRITE.
   *
   *     The note above judged that write benign. It stopped being benign:
   *     a full `test:unit` run rewrote 11 rows of
   *     `mock-data/feature_flags.csv` here, reverting audience columns to
   *     the `store.ts` seed and silently undoing flag settings the
   *     migrations define — with every test passing.
   *
   *     Pointing at the real fixtures is a READ requirement. This says so,
   *     instead of relying on nothing in the boot path deciding to persist.
   */
  process.env.MOCK_DATA_READONLY = "1";
  try {
    const { pglite } = await import("./instance");
    await pglite();
  } finally {
    if (previousSeed === undefined) delete process.env.PGLITE_SEED_CSV;
    else process.env.PGLITE_SEED_CSV = previousSeed;
    if (previousDir === undefined) delete process.env.MOCK_DATA_DIR;
    else process.env.MOCK_DATA_DIR = previousDir;
    if (previousReadOnly === undefined) delete process.env.MOCK_DATA_READONLY;
    else process.env.MOCK_DATA_READONLY = previousReadOnly;
  }
}, BOOT_MS);

async function actors(): Promise<Actor[]> {
  const found = await withSession(service, async (sql) => {
    const admin = await sql.query<{ id: string }>(
      `select p.id from public.profiles p
         join public.role_memberships m
           on m.user_id = p.id and m.role = 'admin' and m.status = 'active'
        where p.is_internal = true
        order by p.id limit 1`,
    );
    const learner = await sql.query<{ id: string }>(
      `select p.id from public.profiles p
         join public.role_memberships m
           on m.user_id = p.id and m.role = 'learner' and m.status = 'active'
        where coalesce(p.is_internal, false) = false
        order by p.id limit 1`,
    );
    return { admin: admin.rows[0]?.id ?? null, learner: learner.rows[0]?.id ?? null };
  });

  const list: Actor[] = [{ label: "service_role", ctx: service }];
  if (found.learner) {
    list.push({ label: "learner", ctx: { role: "authenticated", userId: found.learner } });
  }
  if (found.admin) {
    list.push({ label: "admin", ctx: { role: "authenticated", userId: found.admin } });
  }
  // `anon` too: a function granted to anonymous callers that cannot run for
  // them is a public-facing break, and several projections are so granted.
  list.push({ label: "anon", ctx: { role: "anon", userId: null } });
  return list;
}

/** The function is broken, not merely unwilling. */
const STRUCTURAL = new Set([
  "42P01", // undefined_table
  "42703", // undefined_column
  "42883", // undefined_function
  "42601", // syntax_error
  "42P02", // undefined_parameter
  "42704", // undefined_object
  "42P17", // invalid_object_definition
  "42P18", // indeterminate_datatype
  "42804", // datatype_mismatch
  "42P08", // ambiguous_parameter
  "42725", // ambiguous_function
  /**
   * ⚠️  42702 WAS MISSING, AND IT IS THE CODE THIS SWEEP EXISTS TO CATCH.
   *
   *      `ambiguous_column` is what a `returns table (id …)` function raises
   *      when its body references that column unqualified — because in
   *      plpgsql the output names are VARIABLES, so `where id = p_x` matches
   *      both. The set already had `ambiguous_parameter` and
   *      `ambiguous_function`, the two neighbours, and not this one.
   *
   *      The cost was measured, not hypothetical. TWO defects of exactly this
   *      shape reached the product while this sweep reported "0 STRUCTURAL
   *      BUGS":
   *
   *        · 065 `list_questions` — `id` ambiguous, so `GET /sessions/<id>`
   *          answered 500 for every visitor. Found by the UI journeys, not
   *          here. Fixed in 170.
   *        · 117 `recommend_learning_feed_explore` — `kind` ambiguous, so
   *          `/search` threw for every signed-in learner with a resolvable
   *          domain. Found by the MONKEY run, not here. Fixed in 171.
   *
   *      A sweep whose whole purpose is "can this function actually run"
   *      classified the most common way a function cannot run as a business
   *      refusal, and stayed green through both.
   */
  "42702", // ambiguous_column
  /**
   * ⚠️  0A000 — feature_not_supported. ADDED AFTER IT LET A BROKEN MONEY
   *      FUNCTION THROUGH, IN THE SAME SESSION THE NOTE ABOVE WAS READ.
   *
   *      Migration 207's `claim_payouts_for_retry` took `for update skip
   *      locked` over a query with a LEFT JOIN. Postgres refuses to lock
   *      through the nullable side of an outer join and raises 0A000 — at
   *      EXECUTION time, so `create function` reported success and the
   *      payout retry sweep shipped incapable of running.
   *
   *      0A000 is a genuine "this can never work" code in this context: no
   *      input makes a plan legal that the planner rejects structurally. It
   *      is not a business refusal, and filing it as one is precisely the
   *      failure mode the 42702 note above describes.
   *
   *      Fixed in 208, which also calls the function from inside the
   *      migration — the cheaper guard that would have caught it first.
   */
  "0A000", // feature_not_supported
]);

type Candidate = { name: string; args: number; retset: boolean };

describe("every Postgres function can actually run", () => {
  it("has no function that raises a structural error when called", async () => {
    const { candidates, unswept } = await withSession(service, async (sql) => {
      /**
       * `pronargs = pronargdefaults` means every argument has a default,
       * so `fn()` is a legal call. Trigger functions are excluded — they
       * are only invocable by the trigger machinery and calling one
       * directly always fails with 2F003/0A000, which says nothing.
       */
      const all = await sql.query<{ name: string; nargs: number; ndefaults: number; retset: boolean; rettype: string }>(
        `select p.proname as name,
                p.pronargs as nargs,
                p.pronargdefaults as ndefaults,
                p.proretset as retset,
                t.typname as rettype
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           join pg_type t on t.oid = p.prorettype
          where n.nspname = 'public'
            and p.prokind = 'f'
            and t.typname <> 'trigger'
          order by p.proname`,
      );
      const callable: Candidate[] = [];
      let skipped = 0;
      for (const row of all.rows) {
        if (row.nargs === row.ndefaults) callable.push({ name: row.name, args: row.nargs, retset: row.retset });
        else skipped++;
      }
      return { candidates: callable, unswept: skipped };
    });

    const structural: { name: string; code: string; message: string }[] = [];
    const behavioural: string[] = [];
    let ok = 0;

    /**
     * Every candidate, under every identity. A statement behind
     * `if auth.uid() is not null` is only compiled when somebody IS
     * authenticated, so the same function genuinely has different outcomes
     * per actor — see the header on `actors()`.
     */
    const cast = await actors();
    const seen = new Set<string>();

    for (const who of cast) {
      for (const fn of candidates) {
        // One transaction each, so a function that poisons its transaction
        // cannot take the rest of the sweep down with it.
        const outcome = await withSession(who.ctx, async (sql) => {
          try {
            await sql.query(`select * from public.${fn.name}()`);
            return { kind: "ok" as const };
          } catch (e) {
            const err = e as { code?: string; message?: string };
            return { kind: "error" as const, code: err.code ?? "", message: err.message ?? String(e) };
          }
        }).catch((e: unknown) => {
          const err = e as { code?: string; message?: string };
          return { kind: "error" as const, code: err.code ?? "", message: err.message ?? String(e) };
        });

        if (outcome.kind === "ok") { ok++; continue; }
        if (STRUCTURAL.has(outcome.code)) {
          /**
           * Deduplicated on name+code: a function broken for everybody would
           * otherwise be reported four times and inflate the count. The
           * ACTOR is kept in the label, because "broken only as a learner"
           * and "broken for everyone" are different bugs.
           */
          const key = `${fn.name}|${outcome.code}`;
          if (!seen.has(key)) {
            seen.add(key);
            structural.push({
              name: `${fn.name} @ ${who.label}`,
              code: outcome.code,
              message: outcome.message.split("\n")[0] ?? "",
            });
          }
        } else {
          behavioural.push(`${fn.name} ${outcome.code}`);
        }
      }
    }

    // Printed unconditionally: the coverage number is the point, and a
    // green assertion with 3% coverage would be worthless.
    console.log(
      `\n  functions swept   ${candidates.length}` +
        `\n  as               ${cast.map((a) => a.label).join(", ")}` +
        `\n  calls made        ${candidates.length * cast.length}` +
        `\n  ran clean         ${ok}` +
        `\n  declined (fine)   ${behavioural.length}` +
        `\n  STRUCTURAL BUGS   ${structural.length}` +
        `\n  needed arguments  ${unswept} (not swept - would need invented values)\n`,
    );
    for (const s of structural) {
      console.log(`  BROKEN  ${s.name.padEnd(46)} ${s.code}  ${s.message}`);
    }

    expect(candidates.length).toBeGreaterThan(40);
    expect(structural).toEqual([]);
  }, BOOT_MS);

  /**
   * ═════════════════════════════════════════════════════════════════════
   *  THE OTHER 522 — CALLED WITH SYNTHETIC, TYPE-CORRECT ARGUMENTS
   * ═════════════════════════════════════════════════════════════════════
   *  The sweep above covers only functions callable with no arguments,
   *  which is 14% of them. The rest are the interesting ones: refunds,
   *  payouts, verification, cohort admission.
   *
   *  ⚠️  THE JUSTIFICATION, AND ITS LIMIT.
   *
   *      A STRUCTURAL error is ARGUMENT-INDEPENDENT. `relation "chain"
   *      does not exist` fires when the statement is planned, whatever was
   *      passed in. So invented arguments are entirely adequate for
   *      finding "this function can never run" — which is the one class of
   *      bug that applying a migration cannot detect.
   *
   *      They are NOT adequate for finding logic errors. A refund
   *      calculated wrongly, a policy band applied to the wrong window —
   *      none of that shows up here. This test answers "can it run", not
   *      "is it right". The Gherkin suite answers the second question.
   *
   *  ⚠️  PLAUSIBLE VALUES, NOT NULLS.
   *
   *      `null::uuid` for everything would be simpler and much worse:
   *      guard clauses like `if p_id is null then return; end if;` would
   *      short-circuit before reaching the broken statement, and the test
   *      would report clean coverage of code it never executed. Every
   *      argument gets a plausible, non-null value of its declared type.
   *
   *  ⚠️  EVERY ARGUMENT IS EXPLICITLY CAST.
   *
   *      Without a cast, a wrong-typed literal yields 42804
   *      datatype_mismatch or 22P02 — which the classifier would read as a
   *      structural defect in the function. Casting means any 42804 that
   *      survives originated INSIDE the body, where it is a real finding.
   */
  it("has no argument-taking function that raises a structural error", async () => {
    type ArgFn = { oid: number; name: string; argtypes: string[] };

    const fns = await withSession(service, async (sql) => {
      /**
       * ⚠️  EXTENSION-OWNED FUNCTIONS ARE NOT OURS AND ARE NOT SWEPT.
       *
       *     pg_trgm installs into `public`, so its fifteen GiST/GIN support
       *     functions (gtrgm_union, gin_extract_query_trgm, and the rest)
       *     looked like project functions. They take `internal` and can NEVER
       *     be called from SQL — Postgres raises 0A000, "cannot accept a
       *     value of type internal", by design, for every one of them,
       *     forever.
       *
       *     That is a calling-convention rule, not a broken body, and nothing
       *     in this repo could fix it. Adding 0A000 to the structural set
       *     turned all fifteen into permanent false failures the moment it
       *     landed — a sweep that cries wolf gets muted, which would cost far
       *     more than the code it was added to catch.
       *
       *     Filtered on `pg_depend` rather than a name prefix, because the
       *     next extension will not be called trgm.
       *
       * ⚠️  DO NOT PUT BACKTICKS IN THE SQL BELOW. It is a template literal;
       *     a backtick inside it ends the string and the file stops parsing.
       *     That is how the first version of this filter broke the file.
       */
      const res = await sql.query<{ oid: number; name: string; argtypes: string | null }>(
        `select p.oid::int as oid,
                p.proname as name,
                (select string_agg(format_type(t, null), '|' order by ord)
                   from unnest(p.proargtypes) with ordinality as u(t, ord)) as argtypes
           from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           join pg_type rt on rt.oid = p.prorettype
          where n.nspname = 'public'
            and p.prokind = 'f'
            and rt.typname <> 'trigger'
            and p.pronargs > p.pronargdefaults
            -- Extension-owned functions are not ours. See the note above.
            and not exists (
              select 1 from pg_depend d
               where d.objid = p.oid
                 and d.classid = 'pg_proc'::regclass
                 and d.deptype = 'e'
            )
          order by p.proname`,
      );
      return res.rows.map<ArgFn>((r) => ({
        oid: r.oid,
        name: r.name,
        argtypes: (r.argtypes ?? "").split("|").filter(Boolean),
      }));
    });

    /** A plausible, non-null literal for a declared Postgres type. */
    function literalFor(type: string): string {
      const t = type.toLowerCase().replace(/ /g, "");
      if (t.endsWith("[]")) return `'{}'::${type}`;
      if (t === "uuid") return `'11111111-1111-4111-8111-000000000001'::uuid`;
      if (t.startsWith("timestamp")) return "now()";
      if (t === "date") return "current_date";
      if (t === "time" || t.startsWith("time")) return `'12:00'::${type}`;
      if (t === "interval") return `'1 day'::interval`;
      if (t === "boolean") return "false";
      if (t === "jsonb" || t === "json") return `'{}'::${type}`;
      if (["integer", "bigint", "smallint", "numeric", "real", "doubleprecision"].includes(t)) return `1::${type}`;
      if (t === "inet" || t === "cidr") return `'127.0.0.1'::${type}`;
      if (t === "bytea") return `'\\x00'::bytea`;
      // text, varchar, citext, character, enums, domains and anything else:
      // a short printable string cast to the declared type. Enums will
      // reject it with 22P02, which the classifier treats as behavioural.
      return `'probe'::${type}`;
    }

    const structural: { name: string; code: string; message: string }[] = [];
    const uncallable: string[] = [];
    let declined = 0;
    let ran = 0;

    /**
     * ⚠️  AS EVERY IDENTITY, AND THIS IS THE SWEEP WHERE IT MATTERS MOST.
     *
     *     Both defects the old single-actor sweep missed live here, among
     *     the argument-taking functions:
     *
     *       117  `recommend_learning_feed_explore` — the broken CTE is
     *            behind `if v_uid is not null`, so it only compiles for an
     *            authenticated caller. Clean as service_role, broken as a
     *            learner.
     *       125  `admin_set_flag_rollout` — `require_scope('platform')`
     *            refuses before the body, so its invalid `flag_audit.scope`
     *            insert is only reachable AS AN ADMIN.
     *
     *     Neither is findable without the right identity, no matter how good
     *     the argument synthesis is.
     */
    const cast = await actors();
    const seen = new Set<string>();

    for (const who of cast) {
    for (const fn of fns) {
      const args = fn.argtypes.map(literalFor).join(", ");
      const outcome = await withSession(who.ctx, async (sql) => {
        try {
          await sql.query(`select * from public.${fn.name}(${args})`);
          return { kind: "ok" as const };
        } catch (e) {
          const err = e as { code?: string; message?: string };
          return { kind: "error" as const, code: err.code ?? "", message: err.message ?? String(e) };
        }
      }).catch((e: unknown) => {
        const err = e as { code?: string; message?: string };
        return { kind: "error" as const, code: err.code ?? "", message: err.message ?? String(e) };
      });

      if (outcome.kind === "ok") { ran++; continue; }

      // 22P02 / 22007 mean the synthetic literal was rejected at the
      // boundary (an enum or a stricter domain), so the body never ran.
      // Counted as uncallable rather than clean, so coverage stays honest.
      if (outcome.code === "22P02" || outcome.code === "22007" || outcome.code === "42725") {
        uncallable.push(`${fn.name} ${outcome.code}`);
        continue;
      }

      if (STRUCTURAL.has(outcome.code)) {
        const key = `${fn.name}|${outcome.code}`;
        if (!seen.has(key)) {
          seen.add(key);
          structural.push({
            name: `${fn.name} @ ${who.label}`,
            code: outcome.code,
            message: outcome.message.split("\n")[0] ?? "",
          });
        }
      } else {
        declined++;
      }
    }
    }

    console.log(
      `\n  argument-taking functions  ${fns.length}` +
        `\n  as                         ${cast.map((a) => a.label).join(", ")}` +
        `\n  calls made                 ${fns.length * cast.length}` +
        `\n  ran clean                  ${ran}` +
        `\n  declined (fine)            ${declined}` +
        `\n  could not synthesise args  ${uncallable.length}` +
        `\n  STRUCTURAL BUGS            ${structural.length}\n`,
    );
    for (const s of structural) {
      console.log(`  BROKEN  ${s.name.padEnd(46)} ${s.code}  ${s.message}`);
    }

    expect(fns.length).toBeGreaterThan(400);
    expect(structural).toEqual([]);
  }, BOOT_MS);
});
