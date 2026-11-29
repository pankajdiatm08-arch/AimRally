import { beforeAll, describe, expect, it } from "vitest";
import { withSession, type SessionContext } from "./instance";

/**
 * ═══════════════════════════════════════════════════════════════════════
 *  MIGRATION 218 ACTUALLY RUNS — NOT MERELY APPLIES
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  ⚠️  WHY THIS FILE EXISTS, AND WHY THE MIGRATION'S OWN PROBE WAS NOT
 *      ENOUGH.
 *
 *      `create function` validates plpgsql syntactically and never
 *      resolves identifiers, so a function applies cleanly and can be
 *      incapable of running. This repo has shipped that defect EIGHT
 *      times (164, 065, 117, 060, 125, 207, 211). 218 therefore ships a
 *      `do $$ … $$` probe that calls everything it defines and rolls
 *      back — but a migration's NOTICEs and assertions do not reach
 *      stdout through the cucumber runner, so the evidence goes into a
 *      void. A probe whose result nobody can read is the same shape of
 *      defect as a check that cannot fail. This file is the readable copy.
 *
 *  ⚠️  THE SPECIFIC RISKS BEING RETIRED HERE:
 *
 *       1. **The claim statement.** `leadops_claim_runs` is the
 *          `claim_integration_events` pattern, and that function is the
 *          repo's cautionary tale: 060 wrote `set attempts = attempts + 1`
 *          where `attempts` was also an output parameter name, raised
 *          42702 on every call, and made every institution webhook batch
 *          unclaimable for months while applying perfectly.
 *
 *       2. **An arity change under a live caller.**
 *          `leadops_log_outreach` calls `leadops_suppress_lead`, and 218
 *          changes both signatures. plpgsql resolves a call only when the
 *          statement executes, so the `do_not_contact` branch — the ONLY
 *          one that makes the call — would have been the one place a
 *          missed update surfaced, as a 42883 in production.
 *
 *       3. **Six re-declared bodies.** 175 is the standing lesson:
 *          `create or replace` does not merge, the last definition wins
 *          whole, and re-declaring from a stale copy silently zeroed the
 *          platform fee. Each re-declared function is re-asserted on
 *          BEHAVIOUR, not on existence.
 *
 *  ⚠️  WHAT THIS CANNOT PROVE. PGlite is single-connection, so two
 *      workers claiming concurrently cannot be demonstrated. What is
 *      demonstrated is the observable consequence that `for update skip
 *      locked` exists to produce: a claimed run is not handed out again.
 *      A "select then update" implementation would fail that assertion
 *      too, which is why it is the one worth making here.
 *
 *  ⚠️  FIXTURES COMMIT. `withSession` commits its transaction, so rows
 *      written here persist for the rest of this file. Every fixture is
 *      therefore namespaced (`t218-…`) and each test creates its own, so
 *      no test depends on another's leftovers. Nothing is deleted — 211's
 *      lesson is that a tidy-up DELETE fires referential actions into
 *      immutability triggers.
 */

const service: SessionContext = { role: "service_role", userId: null };

/** 218 migrations against a WASM Postgres is not a millisecond operation. */
const BOOT_MS = 240_000;

type Json = Record<string, unknown>;

async function sqlOne<T>(text: string, params: unknown[] = []): Promise<T | undefined> {
  return withSession(service, async (sql) => {
    const { rows } = await sql.query<T>(text, params);
    return rows[0];
  });
}

/** A source of our own, so nothing here touches a row another test owns. */
async function makeSource(
  label: string,
  platform: string,
  connector: string,
  authMode: string,
  enabled: boolean,
  config: Record<string, unknown> = {},
): Promise<string> {
  const row = await sqlOne<{ v: Json }>(
    `select public.leadops_upsert_source(
       null::uuid, $1, $2, $3, $4, 'learner',
       'Bridge test fixture for migration 218. Never reaches a real API.',
       $6::jsonb, null::text, 30, $5, 'bridge test fixture', 't218-fixture') as v`,
    [platform, connector, authMode, label, enabled, JSON.stringify(config)],
  );
  const id = row?.v?.sourceId;
  if (typeof id !== "string") throw new Error("leadops_upsert_source returned no sourceId");
  return id;
}

describe("218 — the LeadOps ingestion queue, against real Postgres", () => {
  beforeAll(async () => {
    // Boot once here rather than inside the first `it`, so a boot failure
    // reads as a boot failure rather than as that assertion failing.
    await sqlOne<{ n: number }>("select 1 as n");
  }, BOOT_MS);

  /**
   * The cheapest possible check that 218 landed at all. If `actor_label`
   * is missing, every assertion below fails for a reason that has nothing
   * to do with what it is testing.
   */
  it("audit_log.actor_label exists, is nullable text, and is not the uuid actor column", async () => {
    const row = await sqlOne<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable
         from information_schema.columns
        where table_schema = 'public' and table_name = 'audit_log'
          and column_name = 'actor_label'`,
    );
    expect(row?.data_type).toBe("text");
    expect(row?.is_nullable).toBe("YES");

    const actorId = await sqlOne<{ data_type: string }>(
      `select data_type from information_schema.columns
        where table_schema = 'public' and table_name = 'audit_log' and column_name = 'actor_id'`,
    );
    // The point of the new column: the existing one is a uuid FK meaning
    // "the platform user who did this", and an operator name cannot go in
    // it even if somebody wanted to.
    expect(actorId?.data_type).toBe("uuid");
  });

  it("refuses an actor_label longer than the column allows", async () => {
    const attempt = withSession(service, async (sql) => {
      await sql.query(
        `insert into public.audit_log (actor_id, actor_label, actor_role, action)
         values (null, repeat('x', 121), 'sales', 't218.label_too_long')`,
      );
    });
    await expect(attempt).rejects.toThrow(/check constraint|violates/i);
  });

  /**
   * ⚠️  THE WHOLE POINT OF RISK 1. Before 218 this audit row had a NULL
   *     actor and no other field naming anybody, so the log could say what
   *     and when and never who.
   */
  it("enqueues a queued run and records the gate-verified operator — with actor_id still NULL", async () => {
    const source = await makeSource("t218-enqueue-youtube", "youtube", "youtube_comments", "public_api", true);

    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'recruiter',
                'bridge test: the queue exists', 't218-asha') as v`,
      [source],
    );
    expect(queued?.v?.status).toBe("queued");
    const runId = queued?.v?.runId as string;
    expect(typeof runId).toBe("string");

    const run = await sqlOne<{
      status: string;
      attempts: number;
      claimed_at: string | null;
      requested_by_label: string | null;
    }>(
      `select status, attempts, claimed_at, requested_by_label
         from public.lead_ingestion_runs where id = $1`,
      [runId],
    );
    expect(run?.status).toBe("queued");
    expect(run?.attempts).toBe(0);
    expect(run?.claimed_at).toBeNull();
    expect(run?.requested_by_label).toBe("t218-asha");

    const audit = await sqlOne<{
      actor_id: string | null;
      actor_label: string | null;
      actor_role: string | null;
    }>(
      `select actor_id, actor_label, actor_role from public.audit_log
        where action = 'leadops.run_queued' and entity_id = $1`,
      [runId],
    );
    expect(audit?.actor_label).toBe("t218-asha");
    // NULL, and that is correct: a sales operator holds no profile row.
    // The two fields together say "a gated operator, not a platform user".
    expect(audit?.actor_id).toBeNull();
    // 215 wrote 'admin'; 217 took LeadOps out of the admin model, so that
    // was the same shape of lie the null actor was.
    expect(audit?.actor_role).toBe("sales");
  });

  it("records NULL rather than a blank when no operator is supplied", async () => {
    const source = await makeSource("t218-nolabel", "reddit", "reddit_search", "oauth", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: an unattributed enqueue') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;
    const audit = await sqlOne<{ actor_label: string | null }>(
      `select actor_label from public.audit_log
        where action = 'leadops.run_queued' and entity_id = $1`,
      [runId],
    );
    // "Unattributed" and "attributed to nobody" must not be the same value.
    expect(audit?.actor_label).toBeNull();
  });

  /**
   * ⚠️  THE STATEMENT 060 COULD NEVER RUN. If `attempts` were unqualified
   *     inside the claim's UPDATE this throws 42702 and no run is ever
   *     claimable — which is exactly what happened to institution webhook
   *     delivery for months.
   */
  it("claims a queued run exactly once, and increments attempts while doing it", async () => {
    const source = await makeSource("t218-claim", "youtube", "youtube_comments", "public_api", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'mentor',
                'bridge test: claiming is atomic', 't218-bala') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;

    const first = await sqlOne<{ v: Json }>("select public.leadops_claim_runs(20) as v");
    const claimed = (first?.v?.runs ?? []) as Json[];
    const mine = claimed.find((r) => r.runId === runId);
    expect(mine, "the queued run was not returned by the claim").toBeTruthy();
    expect(mine?.targetPersona).toBe("mentor");
    expect(mine?.requestedByLabel).toBe("t218-bala");
    expect((mine?.sourceIds as string[])?.[0]).toBe(source);
    expect(mine?.attempts).toBe(1);
    expect(typeof first?.v?.lockToken).toBe("string");

    const row = await sqlOne<{ status: string; attempts: number; lock_token: string | null }>(
      "select status, attempts, lock_token from public.lead_ingestion_runs where id = $1",
      [runId],
    );
    expect(row?.status).toBe("running");
    expect(row?.attempts).toBe(1);
    expect(row?.lock_token).toBeTruthy();

    /**
     * ⚠️  THE OBSERVABLE CONSEQUENCE OF `for update skip locked`. PGlite
     *     is single-connection so two concurrent workers cannot be shown,
     *     but a claim that re-hands the same run to the next sweep is the
     *     failure that pattern prevents, and it IS observable.
     */
    const second = await sqlOne<{ v: Json }>("select public.leadops_claim_runs(20) as v");
    const again = ((second?.v?.runs ?? []) as Json[]).map((r) => r.runId);
    expect(again).not.toContain(runId);
  });

  it("refuses to queue a run against a source that is switched off", async () => {
    const source = await makeSource("t218-disabled", "reddit", "reddit_search", "oauth", false);
    const attempt = sqlOne(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: the kill switch applies at the door', 't218-asha')`,
      [source],
    );
    await expect(attempt).rejects.toThrow(/SOURCE_DISABLED/);
  });

  it("refuses to queue a run naming a source that does not exist", async () => {
    const attempt = sqlOne(
      `select public.leadops_enqueue_run(
                array['00000000-0000-4000-8000-0000000002f0'::uuid], 'learner',
                'bridge test: unknown source', 't218-asha')`,
    );
    await expect(attempt).rejects.toThrow(/NOT_FOUND/);
  });

  /**
   * A poison run — one whose connector throws every time — would
   * otherwise be re-claimed on every sweep forever, consuming the batch
   * and starving everything behind it. A stalled run nobody can see is
   * worse than a failed one somebody can.
   */
  it("abandons a run that has been claimed five times, rather than claiming it again", async () => {
    const source = await makeSource("t218-poison", "youtube", "youtube_comments", "public_api", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: the attempt cap', 't218-asha') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;
    await withSession(service, async (sql) => {
      await sql.query("update public.lead_ingestion_runs set attempts = 5 where id = $1", [runId]);
    });

    const claim = await sqlOne<{ v: Json }>("select public.leadops_claim_runs(20) as v");
    expect(((claim?.v?.runs ?? []) as Json[]).map((r) => r.runId)).not.toContain(runId);

    const row = await sqlOne<{ status: string; error: string | null; finished_at: string | null }>(
      "select status, error, finished_at from public.lead_ingestion_runs where id = $1",
      [runId],
    );
    expect(row?.status).toBe("failed");
    expect(row?.error).toMatch(/Abandoned/);
    expect(row?.finished_at).toBeTruthy();
  });

  /**
   * A worker that dies mid-run must not strand its run. Without this the
   * run sits at `running` forever and nothing in the console says so.
   */
  it("re-claims a run a dead worker left running", async () => {
    const source = await makeSource("t218-stale", "reddit", "reddit_search", "oauth", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: the staleness clock', 't218-asha') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;
    await withSession(service, async (sql) => {
      await sql.query(
        `update public.lead_ingestion_runs
            set status = 'running', claimed_at = now() - interval '30 minutes', attempts = 1
          where id = $1`,
        [runId],
      );
    });

    const claim = await sqlOne<{ v: Json }>("select public.leadops_claim_runs(20) as v");
    expect(((claim?.v?.runs ?? []) as Json[]).map((r) => r.runId)).toContain(runId);

    const row = await sqlOne<{ attempts: number }>(
      "select attempts from public.lead_ingestion_runs where id = $1",
      [runId],
    );
    expect(row?.attempts).toBe(2);
  });

  it("does not re-claim a run a live worker is still holding", async () => {
    const source = await makeSource("t218-fresh", "youtube", "youtube_comments", "public_api", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: a live worker keeps its run', 't218-asha') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;
    await sqlOne("select public.leadops_claim_runs(20)");

    const claim = await sqlOne<{ v: Json }>("select public.leadops_claim_runs(20) as v");
    expect(((claim?.v?.runs ?? []) as Json[]).map((r) => r.runId)).not.toContain(runId);
  });

  /**
   * ⚠️  THE WORKER AND THE OPERATOR ARE DIFFERENT ACTORS, AND THE LOG
   *     MUST NOT MERGE THEM. Writing the operator's name on the
   *     `run_finished` row would claim they were at the keyboard when the
   *     outbound API calls went out, which they were not.
   */
  it("settles a run naming the WORKER, and carries who asked for it in the metadata", async () => {
    const source = await makeSource("t218-finish", "reddit", "reddit_search", "oauth", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: two actors, one row', 't218-chitra') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;
    await sqlOne("select public.leadops_claim_runs(20)");

    await sqlOne(
      `select public.leadops_finish_run($1::uuid, 'success', 3, 1, 1, null::text,
                jsonb_build_object($2::text, 't218-cursor'), 'cron:sales-runs')`,
      [runId, source],
    );

    const row = await sqlOne<{ status: string; finished_at: string | null }>(
      "select status, finished_at from public.lead_ingestion_runs where id = $1",
      [runId],
    );
    expect(row?.status).toBe("success");
    expect(row?.finished_at).toBeTruthy();

    const cursor = await sqlOne<{ cursor_token: string | null }>(
      "select cursor_token from public.lead_sources where id = $1",
      [source],
    );
    expect(cursor?.cursor_token).toBe("t218-cursor");

    const audit = await sqlOne<{ actor_label: string | null; metadata: Json }>(
      `select actor_label, metadata from public.audit_log
        where action = 'leadops.run_finished' and entity_id = $1`,
      [runId],
    );
    expect(audit?.actor_label).toBe("cron:sales-runs");
    expect(audit?.metadata?.requestedByLabel).toBe("t218-chitra");
  });

  it("still refuses a status that is not one of the four", async () => {
    const source = await makeSource("t218-badstatus", "youtube", "youtube_comments", "public_api", true);
    const queued = await sqlOne<{ v: Json }>(
      `select public.leadops_enqueue_run(array[$1::uuid], 'learner',
                'bridge test: widening kept the guard', 't218-asha') as v`,
      [source],
    );
    const runId = queued?.v?.runId as string;
    // Widening the CHECK to admit `queued` must not have removed it.
    const attempt = withSession(service, async (sql) => {
      await sql.query("update public.lead_ingestion_runs set status = 'halfway' where id = $1", [
        runId,
      ]);
    });
    await expect(attempt).rejects.toThrow(/check constraint|violates/i);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════
   *  THE ARITY TRAP
   * ═══════════════════════════════════════════════════════════════════
   *  `leadops_log_outreach` calls `leadops_suppress_lead`, and 218
   *  changed both signatures. plpgsql resolves that call only when the
   *  statement executes, so this branch is the only place a missed update
   *  would surface — as a 42883 on the one action a person is most likely
   *  to later ask us to justify.
   */
  describe("the re-declared write functions still behave", () => {
    async function makeLead(source: string, suffix: string): Promise<string> {
      const res = await sqlOne<{ v: Json }>(
        `select public.leadops_ingest_signal(
           null::uuid, $1::uuid, $2, $3, now() - interval '1 hour',
           'Bridge test signal for migration 218.',
           'T218 Person', $4, null::text, null::text, null::text,
           '[]'::jsonb, '[]'::jsonb, '{}'::jsonb) as v`,
        [source, `t218-signal-${suffix}`, `t218-identity-${suffix}`, `t218handle${suffix}`],
      );
      const id = res?.v?.leadId;
      if (typeof id !== "string") throw new Error("ingest produced no lead");
      return id;
    }

    it("carries the operator through do_not_contact into the suppression", async () => {
      const source = await makeSource("t218-dnc", "youtube", "youtube_comments", "public_api", true);
      const lead = await makeLead(source, "dnc");

      await sqlOne(
        `select public.leadops_log_outreach($1::uuid, 'call', 'outbound', 'do_not_contact',
                  now(), now(), 'Asked us to stop.', null::timestamptz, null::text,
                  null::timestamptz, 't218-dinesh')`,
        [lead],
      );

      const row = await sqlOne<{ suppressed: boolean; stage: string }>(
        "select suppressed, stage from public.crm_leads where id = $1",
        [lead],
      );
      expect(row?.suppressed).toBe(true);
      expect(row?.stage).toBe("suppressed");

      const audit = await sqlOne<{ actor_label: string | null }>(
        `select actor_label from public.audit_log
          where action = 'leadops.lead_suppressed' and entity_id = $1`,
        [lead],
      );
      expect(audit?.actor_label).toBe("t218-dinesh");
    });

    it("assigns, and names who assigned", async () => {
      const source = await makeSource("t218-assign", "reddit", "reddit_search", "oauth", true);
      const lead = await makeLead(source, "assign");
      await sqlOne(
        `select public.leadops_assign($1::uuid, null::uuid,
                  'bridge test: assignment is attributed', 't218-esha')`,
        [lead],
      );
      const audit = await sqlOne<{ actor_label: string | null; reason: string | null }>(
        `select actor_label, reason from public.audit_log
          where action = 'leadops.lead_assigned' and entity_id = $1`,
        [lead],
      );
      expect(audit?.actor_label).toBe("t218-esha");
      expect(audit?.reason).toMatch(/attributed/);
    });

    it("still refuses a recording with no captured consent", async () => {
      const source = await makeSource("t218-rec", "youtube", "youtube_comments", "public_api", true);
      const lead = await makeLead(source, "rec");
      const attempt = sqlOne(
        `select public.leadops_log_outreach($1::uuid, 'call', 'outbound', 'connected',
                  now(), now(), null::text, null::timestamptz,
                  'https://example.org/t218.mp3', null::timestamptz, 't218-asha')`,
        [lead],
      );
      await expect(attempt).rejects.toThrow(/RECORDING_CONSENT_REQUIRED/);
    });

    it("still refuses an assignment with no reason, and an unknown lead", async () => {
      const source = await makeSource("t218-guards", "reddit", "reddit_search", "oauth", true);
      const lead = await makeLead(source, "guards");
      await expect(
        sqlOne("select public.leadops_assign($1::uuid, null::uuid, '   ', 't218-asha')", [lead]),
      ).rejects.toThrow(/REASON_REQUIRED/);
      await expect(
        sqlOne(
          `select public.leadops_assign('00000000-0000-4000-8000-0000000002f1'::uuid,
                    null::uuid, 'bridge test: no such lead', 't218-asha')`,
        ),
      ).rejects.toThrow(/NOT_FOUND/);
    });

    it("still writes the source audit row, with its before/after and its operator", async () => {
      const source = await makeSource("t218-upsert", "youtube", "youtube_comments", "public_api", false);
      await sqlOne(
        `select public.leadops_upsert_source($1::uuid, 'youtube', 'youtube_comments',
                  'public_api', 't218-upsert', 'learner',
                  'Bridge test fixture for migration 218. Never reaches a real API.',
                  '{}'::jsonb, null::text, 30, true,
                  'bridge test: switching a source on', 't218-farah')`,
        [source],
      );
      const audit = await sqlOne<{ actor_label: string | null; metadata: Json }>(
        `select actor_label, metadata from public.audit_log
          where action = 'leadops.source_updated' and entity_id = $1`,
        [source],
      );
      expect(audit?.actor_label).toBe("t218-farah");
      // The before/after pair is the thing that answers "who switched this
      // on", and a re-declaration that dropped it would still pass every
      // other assertion in this file.
      expect((audit?.metadata?.after as Json | undefined)?.enabled).toBe(true);
      expect((audit?.metadata?.before as Json | undefined)?.enabled).toBe(false);
    });

    /**
     * ═══════════════════════════════════════════════════════════════
     *  MIGRATION 220 — CONFIG IS NOT ERASED BY OMISSION
     * ═══════════════════════════════════════════════════════════════
     *  `PATCH /api/sales/sources` reads a source and writes every field
     *  back. It omitted `config`, and the repository turned the omission
     *  into `{}` — so switching a source off and on again replaced
     *  `{"query": "python mentor"}` with `{}` and the next run failed
     *  with "no query configured" while nothing said the configuration
     *  had been deleted. Reported by an external re-audit.
     *
     *  ⚠️  THE FUNCTION WAS ALREADY CORRECT: 215's update branch is
     *      `config = coalesce(p_config, s.config)`, carried through
     *      verbatim by 218. The defect was entirely in the repository.
     *      So the value of these two tests is not that they prove a
     *      change — it is that they pin a contract that was documented
     *      nowhere and was therefore free to be lost in the layer above.
     */
    it("leaves the stored config alone when p_config is NULL", async () => {
      const source = await makeSource(
        "t218-config-keep",
        "reddit",
        "reddit_search",
        "oauth",
        true,
        { query: "bpsc mentor", subreddits: ["r/one"] },
      );

      // The kill switch, as it behaves after the repository fix: every
      // field written back, config omitted and therefore NULL.
      await sqlOne(
        `select public.leadops_upsert_source($1::uuid, 'reddit', 'reddit_search', 'oauth',
                  't218-config-keep', 'learner',
                  'Bridge test fixture for migration 218. Never reaches a real API.',
                  null::jsonb, null::text, 30, false,
                  'bridge test: switching it off', 't218-asha')`,
        [source],
      );

      const row = await sqlOne<{ config: Json; enabled: boolean }>(
        "select config, enabled from public.lead_sources where id = $1",
        [source],
      );
      expect(row?.config?.query).toBe("bpsc mentor");
      // …and the rest of that call still applied, so NULL means "no
      // change to this field" rather than "ignore the statement".
      expect(row?.enabled).toBe(false);
    });

    it("clears the stored config when p_config is an explicit {}", async () => {
      const source = await makeSource(
        "t218-config-clear",
        "reddit",
        "reddit_search",
        "oauth",
        true,
        { query: "bpsc mentor" },
      );
      await sqlOne(
        `select public.leadops_upsert_source($1::uuid, 'reddit', 'reddit_search', 'oauth',
                  't218-config-clear', 'learner',
                  'Bridge test fixture for migration 218. Never reaches a real API.',
                  '{}'::jsonb, null::text, 30, true,
                  'bridge test: clearing it deliberately', 't218-asha')`,
        [source],
      );
      const row = await sqlOne<{ config: Json }>(
        "select config from public.lead_sources where id = $1",
        [source],
      );
      // Without this the fix could have been "always keep the old
      // config", which would make a deliberate clear impossible — a
      // different bug wearing the same fix.
      expect(row?.config).toEqual({});
    });

    /**
     * ═══════════════════════════════════════════════════════════════
     *  MIGRATION 220 — ONE YOUTUBE SOURCE, ONE VIDEO
     * ═══════════════════════════════════════════════════════════════
     *  A YouTube page token belongs to one video and a source holds one
     *  `cursor_token`, so a source naming three videos replayed one
     *  video's token against all three.
     */
    it("refuses a youtube source naming more than one video", async () => {
      const attempt = sqlOne(
        `select public.leadops_upsert_source(
                  null::uuid, 'youtube', 'youtube_comments', 'public_api',
                  't218-two-videos', 'learner',
                  'Bridge test fixture for migration 218. Never reaches a real API.',
                  jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_B')),
                  null::text, 30, true, 'bridge test: two videos', 't218-asha')`,
      );
      await expect(attempt).rejects.toThrow(/only one video/);
    });

    it("accepts one video, and refuses an edit that would widen it to two", async () => {
      const source = await makeSource(
        "t218-one-video",
        "youtube",
        "youtube_comments",
        "public_api",
        true,
        { videoIds: ["VID_A"] },
      );
      const attempt = sqlOne(
        `select public.leadops_upsert_source($1::uuid, 'youtube', 'youtube_comments',
                  'public_api', 't218-one-video', 'learner',
                  'Bridge test fixture for migration 218. Never reaches a real API.',
                  jsonb_build_object('videoIds', jsonb_build_array('VID_A', 'VID_B')),
                  null::text, 30, true, 'bridge test: widening it', 't218-asha')`,
        [source],
      );
      await expect(attempt).rejects.toThrow(/only one video/);
    });

    it("leaves other connectors alone — a trigger that denied everything would pass the test above", async () => {
      const source = await makeSource(
        "t218-many-subreddits",
        "reddit",
        "reddit_search",
        "oauth",
        true,
        { subreddits: ["r/one", "r/two", "r/three"] },
      );
      const row = await sqlOne<{ config: Json }>(
        "select config from public.lead_sources where id = $1",
        [source],
      );
      expect((row?.config?.subreddits as string[])?.length).toBe(3);
    });

    it("has the one-video trigger installed and enabled", async () => {
      const row = await sqlOne<{ tgenabled: string }>(
        `select t.tgenabled from pg_trigger t
          where t.tgrelid = 'public.lead_sources'::regclass
            and t.tgname = 'trg_lead_sources_youtube_one_video'`,
      );
      // 220's own probe disables it for one INSERT to manufacture a
      // legacy row and re-enables it; a probe that failed to restore it
      // would leave the guard off for every later migration and for the
      // running app.
      expect(row?.tgenabled).toBe("O");
    });

    it("still starts a synchronous run for the push paths", async () => {
      const source = await makeSource("t218-push", "import", "authorized_export", "authorized_export", true);
      const started = await sqlOne<{ v: Json }>(
        `select public.leadops_start_run(array[$1::uuid], 'institution',
                  'bridge test: an authorised import runs inline', 't218-gita') as v`,
        [source],
      );
      const runId = started?.v?.runId as string;
      const row = await sqlOne<{ status: string; requested_by_label: string | null }>(
        "select status, requested_by_label from public.lead_ingestion_runs where id = $1",
        [runId],
      );
      // `running`, not `queued`: there is nothing to fan out to.
      expect(row?.status).toBe("running");
      expect(row?.requested_by_label).toBe("t218-gita");
    });
  });
});
