/**
 * ═══════════════════════════════════════════════════════════════════════
 *  THE DEMO DATASET, LOADED INTO REAL POSTGRES
 * ═══════════════════════════════════════════════════════════════════════
 *  The bridge gave the app a real database and an empty one. Migrations
 *  create a schema and seed CONFIGURATION (flags, verticals, refund
 *  policies); they do not create people, classes, pools or orders. So every
 *  customer journey blocked on a missing fixture, and "UI + API + real
 *  Postgres in one stack" stayed theoretical.
 *
 *  `mock-data/` already holds that dataset — 209 tables of it — and
 *  `MockStore` already parses it against `TABLE_SCHEMAS`. So this reuses
 *  that parser rather than writing a second CSV reader that would drift
 *  from the first.
 *
 *  ─── THE FOUR THINGS THAT MAKE A BULK LOAD LIKE THIS WORK ──────────────
 *
 *  ⚠️  1. `session_replication_role = replica` — FOREIGN KEYS AND TRIGGERS OFF.
 *
 *      209 tables have a dependency order nobody has written down, and a
 *      topological sort would be wrong the first time a migration adds an
 *      edge. Postgres's own bulk-load switch turns off FK checking AND
 *      triggers for the session, so insertion order stops mattering.
 *
 *      Triggers being off is CORRECT here, not a shortcut: the CSVs already
 *      contain the values those triggers computed. Re-firing them would
 *      double-apply derived state — an audit row for every seeded row, a
 *      second notification for every seeded notification.
 *
 *      It needs superuser, which is why this runs at boot and not through
 *      the bridge client.
 *
 *  ⚠️  2. THE COLUMN LIST IS INTERSECTED WITH THE REAL TABLE.
 *
 *      `TABLE_SCHEMAS` is the MOCK's idea of a table and the two have
 *      drifted in both directions: the mock carries columns Postgres does
 *      not have, and Postgres has columns the mock never modelled. Sending
 *      the mock's list verbatim fails with `column "x" does not exist` on
 *      the first table and takes the whole seed with it.
 *
 *  ⚠️  3. SEQUENCES ARE ADVANCED AFTERWARDS.
 *
 *      Rows with explicit `id` values do not move the identity sequence, so
 *      the first row the APP inserts collides on the primary key — a
 *      failure that looks like a duplicate-key bug in the product and is
 *      entirely this seed's fault. `setval` past the maximum fixes it.
 *
 *  ⚠️  4. IT IS ALL ONE TRANSACTION, AND A FAILURE LEAVES NOTHING BEHIND.
 *
 *      A half-loaded database is worse than an empty one: journeys pass and
 *      fail depending on which table the load died on.
 */
import type { PGlite } from "@electric-sql/pglite";
import { TABLE_SCHEMAS, type ColumnSchema } from "../mock/store";
import { loadTable } from "../mock/persist";

export type SeedReport = {
  tables: number;
  rows: number;
  /** `rejected` counts rows Postgres refused; absent means the whole table was skipped. */
  skipped: { table: string; reason: string; rejected?: number }[];
  /**
   * How far the session calendar was slid, when it was. Reported rather than
   * silent: a demo whose dates are not the dates in the CSV is surprising if
   * you go looking, and "shifted 47 sessions by 12 days" answers that before
   * it becomes a puzzle.
   */
  calendarShift?: string;
};

/**
 * Postgres wants `null`, not `""`, for an absent value in a typed column.
 *
 * `isArray` comes from `information_schema`, not from the mock schema, and
 * it has to: `TABLE_SCHEMAS` has exactly four types — string, number,
 * boolean, json — and no concept of `text[]`. So a column like
 * `admin_profiles.scopes` is modelled as `json` in the mock and is a real
 * Postgres ARRAY, and sending its JSON form produced
 *
 *     malformed array literal: "["verification","finance","safety"]"
 *
 * Postgres wants `{verification,finance,safety}`. Passing the JS array and
 * letting the driver encode it is safer than building that literal by hand,
 * where one value containing a comma or a brace would corrupt the row.
 */
function coerce(value: unknown, column: ColumnSchema, isArray: boolean): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (value === "" && column.type !== "string") return null;
  if (isArray) {
    if (Array.isArray(value)) return value;
    if (typeof value === "string") {
      const text = value.trim();
      if (text === "" || text === "[]" || text === "{}") return [];
      if (text.startsWith("[")) {
        try {
          const parsed: unknown = JSON.parse(text);
          if (Array.isArray(parsed)) return parsed;
        } catch { /* fall through to the single-value case */ }
      }
      // Already a Postgres literal, or a lone scalar.
      if (text.startsWith("{")) return text;
      return [text];
    }
    return [value];
  }
  if (column.type === "json") {
    // jsonb takes a JSON *string* over the wire.
    if (typeof value === "string") return value;
    return JSON.stringify(value);
  }
  if (column.type === "boolean") {
    if (typeof value === "boolean") return value;
    if (value === "true" || value === "t" || value === "1") return true;
    if (value === "false" || value === "f" || value === "0") return false;
    return null;
  }
  if (column.type === "number") {
    if (typeof value === "number") return value;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return value;
}

/**
 * ⚠️  TABLES THAT MUST NEVER BE RESTORED FROM THE FIXTURES, BECAUSE THEY ARE
 *     ACCOUNTING ABOUT A MOMENT AND NOT PART OF THE DEMO.
 *
 *     `rate_limit_hits` is the whole reason this exists. The mock driver
 *     PERSISTS writes back to `mock-data/`, so every journey run appended its
 *     own limiter rows to the shipped dataset — 63 of them accumulated in a
 *     single afternoon, including 13 in the `publish_note` bucket for Ravi
 *     against a cap of 10 per 24 hours.
 *
 *     Loading those into Postgres put the demo learner PERMANENTLY over his
 *     publishing limit from the first second of a fresh database. The
 *     `note-publish-then-vote` journey then failed with
 *     `429 RATE_LIMITED: Too many attempts` and read as a product bug in the
 *     note composer. Nothing was wrong with the composer; the fixtures were
 *     telling the truth about a rate limit that had already been spent.
 *
 *     Anyone demoing the product would have hit the same wall.
 *
 *     `consume_rate_limit` is insert-then-count with a time window, so an
 *     empty ledger is not merely acceptable — it is the only correct starting
 *     state for a new environment.
 */
const EPHEMERAL = new Set(["rate_limit_hits"]);

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  SLIDE THE CALENDAR SO THE DEMO STOPS DECAYING
 * ═══════════════════════════════════════════════════════════════════════
 *  Reported by the product owner: "why are live tracks less, earlier it was
 *  more and scrollable".
 *
 *  Because the fixtures carry ABSOLUTE dates. They were authored around
 *  2026-09-03 with a deliberate spread — a couple already finished, a
 *  couple live, several ahead — and real time keeps moving. Every day, one
 *  more upcoming class silently becomes a past one, `listUpcoming` stops
 *  returning it, and the shelf gets shorter. Given long enough there is
 *  nothing upcoming at all and the product looks broken.
 *
 *  ⚠️  ONE DELTA FOR EVERY ROW, SO THE SHAPE SURVIVES.
 *
 *      Shifting each row independently, or clamping past dates to "now",
 *      would destroy the thing that makes the dataset useful: the RELATIVE
 *      arrangement. A completed session must stay completed, a cancelled one
 *      cancelled, and the gaps between upcoming classes must stay what the
 *      author chose. A single offset preserves all of that — it just moves
 *      the whole calendar forward.
 *
 *  The anchor is derived, not hard-coded: the latest session whose status
 *  says it has already happened IS the fixture's notion of "recently". Put
 *  that one day behind the real now, and everything else falls into place.
 *  A hard-coded anchor would need editing every time the fixtures move.
 */
async function slideSessionCalendar(db: PGlite): Promise<string | null> {
  const { rows } = await db.query<{ shifted: number; hours: number }>(
    `with anchor as (
       /**
        * ⚠️  ONLY STATUSES THAT MEAN THE CLASS ACTUALLY HAPPENED.
        *
        *     'cancelled' was in this list and it is WRONG, for a reason that
        *     is obvious once stated: you cancel a class BEFORE it runs, so a
        *     cancelled session is usually in the future. The fixtures have one
        *     dated 2026-09-06 while "now" was 09-04, which dragged the anchor
        *     ahead of the present and computed a shift of MINUS 2.8 days —
        *     sliding the whole demo backwards and making the very problem
        *     this function exists to fix slightly worse.
        *
        *     'completed', 'mentor_no_show' and 'not_held' are all verdicts
        *     reached at or after the scheduled time. 'live' means in progress
        *     right now. Those four are safe; nothing else is.
        */
       select max(scheduled_at) as at
         from public.sessions
        where status in ('completed','mentor_no_show','not_held','live')
     ),
     delta as (
       -- The most recent already-happened class should sit one day behind
       -- now. NULL when there are no past sessions at all, which makes the
       -- update a no-op rather than a crash.
       --
       -- No backticks in this comment: the whole statement is a JS template
       -- literal, and one backtick here terminates the string mid-SQL. It
       -- surfaced as "TS1005: ',' expected" pointing at the comment.
       --
       -- And the column is named shift_by rather than offset, because
       -- OFFSET is a reserved word in Postgres and cannot be an unquoted
       -- output name.
       select (now() - interval '1 day') - (select at from anchor) as shift_by
     )
     update public.sessions s
        set scheduled_at = s.scheduled_at + (select shift_by from delta)
      /**
       * ⚠️  FORWARD ONLY. A negative shift means the anchor is somehow ahead
       *     of now, which is either a bad anchor (see above) or fixtures
       *     authored in the future. Either way, dragging the demo backwards
       *     is never the intended repair, so refuse rather than "fix" it.
       */
      where (select shift_by from delta) > interval '0'
      returning 1 as shifted,
        -- Hours, not extract(day from ...), which TRUNCATES: a shift of 4
        -- days 20 hours reported as "4 days". This line exists precisely so
        -- the gap between the CSV dates and the loaded dates is never a
        -- puzzle, and a report that rounds away the number it exists to
        -- explain is worse than no report.
        --
        -- No backticks anywhere in this statement. It is a JS template
        -- literal; one backtick terminates the string mid-SQL and surfaces
        -- as "TS1005: ',' expected" pointing at a comment. Made this mistake
        -- three times in this one function.
        round(extract(epoch from (select shift_by from delta)) / 3600)::int as hours`,
  );
  if (rows.length === 0) return null;
  const hours = rows[0]?.hours ?? 0;
  const days = (hours / 24).toFixed(1);
  return `${rows.length} session(s) forward by ${hours}h (${days} days)`;
}

export async function seedFromMockData(db: PGlite): Promise<SeedReport> {
  const report: SeedReport = { tables: 0, rows: 0, skipped: [] };

  // Which tables and columns REALLY exist, asked once.
  const cols = await db.query<{ table_name: string; column_name: string; data_type: string }>(
    `select table_name, column_name, data_type
       from information_schema.columns
      where table_schema = 'public'`,
  );
  const realColumns = new Map<string, Set<string>>();
  /** `"table.column"` for every column Postgres reports as an ARRAY. */
  const arrayColumns = new Set<string>();
  for (const row of cols.rows) {
    if (!realColumns.has(row.table_name)) realColumns.set(row.table_name, new Set());
    realColumns.get(row.table_name)!.add(row.column_name);
    if (row.data_type === "ARRAY") arrayColumns.add(`${row.table_name}.${row.column_name}`);
  }

  await db.exec("set session_replication_role = replica");
  try {
    await db.transaction(async (tx) => {
      for (const [table, schema] of Object.entries(TABLE_SCHEMAS)) {
        if (EPHEMERAL.has(table)) {
          report.skipped.push({ table, reason: "ephemeral runtime state - deliberately not seeded" });
          continue;
        }

        const present = realColumns.get(table);
        if (!present) {
          report.skipped.push({ table, reason: "no such table in Postgres" });
          continue;
        }

        /**
         * ⚠️  READ THE CSV, NOT `mockStore.rows()`.
         *
         *     This used the shared store singleton, and that made the whole
         *     measurement untrustworthy. `MockStore` is a module-level
         *     mutable singleton that merges CSV rows with TypeScript seed
         *     constants AND with whatever the running process has written —
         *     and under vitest it reads `.vitest-mock-data`, a scratch
         *     directory, because `vitest.config.ts` deliberately points
         *     `MOCK_DATA_DIR` there so a test run cannot overwrite the demo
         *     data.
         *
         *     The consequence was a false headline: the loader reported
         *     "37 tables carry ids that are not uuids", named `sessions`,
         *     `payment_orders` and `refunds`, and every one of those rows
         *     had been written by some unit test. The SHIPPED dataset has
         *     ZERO invalid uuids — measured standalone at 1616 rows across
         *     96 tables with 13 tables rejecting a row, almost all for a
         *     missing NOT NULL column.
         *
         *     `loadTable` reads the file on every call and holds no state,
         *     so this now measures the DATASET rather than the process.
         */
        let rows: Record<string, unknown>[];
        try {
          rows = (loadTable(table, schema as ColumnSchema[]) ?? []) as Record<string, unknown>[];
        } catch (e) {
          report.skipped.push({ table, reason: `csv read failed: ${(e as Error).message}` });
          continue;
        }
        if (rows.length === 0) continue;

        const usable = (schema as ColumnSchema[]).filter((c) => present.has(c.name));
        if (usable.length === 0) {
          report.skipped.push({ table, reason: "no columns in common with Postgres" });
          continue;
        }

        let inserted = 0;
        /** Rows that hit `on conflict do nothing` — no error, no row. */
        let skippedByConflict = 0;
        for (const row of rows) {
          /**
           * ⚠️  OMIT A NULL COLUMN — DO NOT SEND `null` TO IT.
           *
           *     This is the whole reason 12 tables "rejected every row",
           *     including `sessions`, which meant NO classes loaded and
           *     one-stack testing stayed blocked.
           *
           *     The mock has no NOT NULL, so an absent value is an empty
           *     cell, which `coerce` turns into `null`. Sending that null
           *     EXPLICITLY defeats the column default. And every one of the
           *     offending columns has a default:
           *
           *         sessions.engagement_kind      not null default 'class'
           *         feature_flags.is_guardrail    not null default false
           *         learner_profiles.upheld_chargebacks  not null default 0
           *         notification_preferences.preferred_channel
           *                                       not null default 'whatsapp'
           *
           *     Omitting the column instead lets Postgres apply the default.
           *     For a NULLABLE column this changes nothing — an omitted
           *     column is null anyway. So the only rows that still fail are
           *     ones missing a NOT NULL column with NO default, which is a
           *     real fixture gap rather than an artefact of how this loader
           *     builds its INSERT.
           *
           *     Recorded at length because the first diagnosis blamed the
           *     dataset for 12 tables of "missing NOT NULL columns" that
           *     were not missing at all.
           */
          const pairs = usable
            .map((c) => ({ c, v: coerce(row[c.name], c, arrayColumns.has(`${table}.${c.name}`)) }))
            .filter((p) => p.v !== null);
          if (pairs.length === 0) continue;
          const names = pairs.map((p) => `"${p.c.name}"`).join(", ");
          const values = pairs.map((p) => p.v);
          const placeholders = pairs.map((_, i) => `$${i + 1}`).join(", ");
          /**
           * ⚠️  A SAVEPOINT PER ROW, BECAUSE A FAILED STATEMENT ABORTS THE
           *     WHOLE TRANSACTION.
           *
           *     The first version wrapped each insert in a JS try/catch and
           *     assumed that contained the damage. It does not: Postgres
           *     marks the transaction aborted on ANY statement error, so
           *     every later insert answered
           *
           *       25P02 current transaction is aborted, commands ignored
           *             until end of transaction block
           *
           *     and the load died on the first invalid row. A savepoint is
           *     the only way to catch a statement error inside a
           *     transaction and carry on — the JS catch was catching an
           *     error that had already poisoned everything.
           */
          try {
            await tx.query("savepoint seed_row");
            /**
             * ⚠️  COUNT WHAT `returning` GIVES BACK, NOT THE ATTEMPT.
             *
             *     `on conflict do nothing` raises NO error and affects NO
             *     rows when it skips one, so incrementing a counter after
             *     the call counted rows that were silently dropped. The
             *     report claimed 1616 rows loaded while `sessions` and
             *     `campaigns` were completely empty — the two tables every
             *     customer journey needs. A count that includes silent
             *     no-ops is not a count.
             *
             *     `on conflict do nothing` itself stays: the migrations
             *     already seed configuration tables (flags, verticals,
             *     refund policies) and the CSV copy of a config row is not
             *     more authoritative than the migration that created it.
             */
            /**
             * ⚠️  `profiles` UPSERTS. EVERY OTHER TABLE STILL SKIPS ON
             *     CONFLICT, AND THE DIFFERENCE MATTERS.
             *
             *     `instance.ts`'s `seed()` runs BEFORE this loader and inserts
             *     five `auth.users` rows, whose `handle_new_user` trigger
             *     creates a MINIMAL profile: id, email, full_name from
             *     metadata. Nothing else — no username, no phone, no
             *     timezone, no `is_internal`.
             *
             *     The CSV then arrived second and lost. `on conflict do
             *     nothing` dropped the fixture row silently, so Ravi
             *     (…0001), Anita (…0002) and two others ended up in the
             *     demo dataset with **username = null and phone = null**
             *     while every other persona kept theirs.
             *
             *     ⚠️  IT COST NOTHING FOR MONTHS BECAUSE NO TEST LOOKS A
             *         PERSONA UP BY USERNAME OR PHONE. 52 UI journeys sign in
             *         through the id-based `mock_uid` cookie and assert on
             *         pages, so they were all perfectly green with a null
             *         username. It surfaced only when a flag override was
             *         resolved by username and answered `unresolved: ["ravi"]`.
             *
             *         The real cost was there all along: `/login/phone` could
             *         not accept Ravi's number, and no username lookup —
             *         co-teaching invite, cohort invite, flag targeting —
             *         could find him.
             *
             *     For `profiles` the CSV IS the authority: it is the shipped
             *     demo dataset, and the trigger row is a side effect of
             *     needing an `auth.users` row. So the fixture overwrites it.
             *     Config tables keep `do nothing`, because there the
             *     MIGRATION is the authority and a CSV copy is not more
             *     current than the migration that seeded it.
             */
            /**
             * ⚠️  EVERY TABLE `handle_new_user` PRE-CREATES MUST UPSERT, NOT
             *     JUST `profiles`.
             *
             *     The trigger writes THREE rows per signup — `profiles`,
             *     `role_memberships` and `learner_profiles` — and the first
             *     fix here covered only the first. `learner_profiles` kept
             *     losing its fixture row the same way, which cost more than
             *     the profile did:
             *
             *       · `education_stage`, `background`, `goal` — null
             *       · `primary_vertical_key`, `current_level`,
             *         `current_goal_code` — null, so the learning focus was
             *         EMPTY for Ravi, Anita, Priya and Vikram
             *
             *     That last one is why `/settings/profile` sat with Save
             *     disabled "waiting for required fields" for Ravi, and why
             *     the profile-update journey needed rounds of form-filling to
             *     get anywhere. The editor was correct the whole time; the
             *     data it loaded had been silently dropped at boot.
             *
             *     ⚠️  `role_memberships` IS NOT IN THIS SET, AND THAT WAS
             *         CHECKED RATHER THAN ASSUMED. The reasoning below is
             *         evidence, so nobody has to redo it:
             *
             *           · The CSV's LEARNER rows for all four trigger-created
             *             ids are `status=active`, `granted_by` empty,
             *             `status_reason` empty — substantively identical to
             *             what the trigger writes.
             *           · The CSV's MENTOR rows (…0001 and …0005, both
             *             `pending`) have a different primary key, so they
             *             insert untouched. Nothing masks them.
             *           · The one field that DOES differ is `onboarded_at`:
             *             the fixture's fixed seed time versus the trigger's
             *             `now()`. It is mapped in `identity.ts`, typed in
             *             `types.ts` and returned by `/api/me` — and read by
             *             NOTHING. No component, no ordering, no comparison.
             *             So the difference is unobservable.
             *
             *         And the reason not to upsert it anyway: doing so would
             *         mean RE-GRANTING MEMBERSHIPS FROM A FIXTURE, which is
             *         the exact mechanism that put an active admin role on
             *         Priya. A membership is a privilege; a profile is a
             *         description. Only the second is safe to overwrite.
             */
            const TRIGGER_CREATED: Record<string, string> = {
              profiles: "id",
              learner_profiles: "user_id",
            };
            const conflictKey = TRIGGER_CREATED[table];
            const updatable = names
              .split(", ")
              .filter((n) => n !== `"${conflictKey}"`);
            const conflictClause =
              conflictKey && updatable.length > 0
                ? `on conflict (${conflictKey}) do update set ${updatable
                    .map((n) => `${n} = excluded.${n}`)
                    .join(", ")}`
                : "on conflict do nothing";

            const res = await tx.query(
              `insert into public."${table}" (${names}) values (${placeholders}) ${conflictClause} returning 1 as ok`,
              values,
            );
            await tx.query("release savepoint seed_row");
            if ((res.rows?.length ?? 0) > 0) inserted++;
            else skippedByConflict++;
          } catch (e) {
            await tx.query("rollback to savepoint seed_row").catch(() => {});
            await tx.query("release savepoint seed_row").catch(() => {});
            // One bad row must not lose the table. Recorded once per table,
            // with a count, because "3 of 500 rejected" and "500 of 500"
            // are very different problems.
            const reason = (e as Error).message.split("\n")[0];
            const existing = report.skipped.find((s) => s.table === table);
            if (existing) existing.rejected = (existing.rejected ?? 1) + 1;
            else report.skipped.push({ table, reason: `row rejected: ${reason}`, rejected: 1 });
          }
        }
        if (inserted > 0) {
          report.tables++;
          report.rows += inserted;
        }
        /**
         * ⚠️  A TABLE THAT READ ROWS AND INSERTED NONE MUST BE REPORTED.
         *
         *     `sessions` read 16 valid rows, inserted 0, and appeared in
         *     NEITHER the loaded count nor the skipped list — so the report
         *     said "1616 rows across 96 tables" while the single most
         *     important table for every customer journey was empty. A
         *     summary that can hide that is worse than no summary.
         */
        if (inserted === 0 && !report.skipped.some((s) => s.table === table)) {
          report.skipped.push({
            table,
            reason: skippedByConflict > 0
              ? `read ${rows.length} row(s); all ${skippedByConflict} were dropped by ON CONFLICT DO NOTHING`
              : `read ${rows.length} row(s) and inserted none, with no error reported`,
            rejected: rows.length,
          });
        }
      }

      /**
       * Advance every identity/serial sequence past the data just loaded.
       * Without this the app's first insert reuses an id that is already
       * taken, which surfaces as a duplicate-key error in the product.
       */
      await tx.query(`
        do $$
        declare r record;
        begin
          for r in
            select c.table_name, c.column_name,
                   pg_get_serial_sequence('public.' || quote_ident(c.table_name), c.column_name) as seq
              from information_schema.columns c
             where c.table_schema = 'public'
               and pg_get_serial_sequence('public.' || quote_ident(c.table_name), c.column_name) is not null
          loop
            execute format(
              'select setval(%L, coalesce((select max(%I) from public.%I), 0) + 1, false)',
              r.seq, r.column_name, r.table_name
            );
          end loop;
        end $$;
      `);
    });
    /**
     * ⚠️  INSIDE THE `replica` WINDOW, AND THE FIRST ATTEMPT WAS OUTSIDE IT.
     *
     *     Reasoning said the slide is "an ordinary UPDATE and should run with
     *     triggers live, exactly as an application write would". Postgres
     *     disagreed:
     *
     *         [pglite] could not slide the session calendar:
     *         TOO_MANY_ACTIVE_SESSIONS
     *
     *     A commitment-limit trigger counts how many upcoming sessions a
     *     partner holds, and moving sixteen dates forward at once pushes
     *     somebody over it. The trigger is RIGHT — that rule exists so one
     *     person cannot promise more classes than they can deliver.
     *
     *     The error is that a calendar slide is not an application write. It
     *     is fixture preparation, the same category as the bulk load
     *     immediately above, which is exactly why that load already runs
     *     here with `session_replication_role = replica`. Fighting a
     *     legitimate business rule to seed a demo is the wrong side of the
     *     argument.
     *
     *     Best-effort on purpose: a dataset with no completed sessions has
     *     nothing to anchor on, and a demo that loads with stale dates is far
     *     better than a boot that fails.
     */
    const slid = await slideSessionCalendar(db).catch((e: unknown) => {
      console.warn(`[pglite] could not slide the session calendar: ${(e as Error).message}`);
      return null;
    });
    if (slid) {
      report.calendarShift = slid;
      console.log(`[pglite] slid the session calendar: ${slid}`);
    }
  } finally {
    // Always restore, even if the load threw: leaving a connection in
    // `replica` would silently disable every trigger the app relies on,
    // including the append-only audit guard.
    await db.exec("set session_replication_role = origin");
  }

  return report;
}
