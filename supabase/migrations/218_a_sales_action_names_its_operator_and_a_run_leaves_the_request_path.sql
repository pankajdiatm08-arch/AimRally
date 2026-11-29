-- ═══════════════════════════════════════════════════════════════════════
--  218 — A SALES ACTION NAMES ITS OPERATOR, AND AN INGESTION RUN LEAVES
--        THE REQUEST PATH
-- ═══════════════════════════════════════════════════════════════════════
--
--  Two defects, reported against 215/217, resolved here rather than
--  documented again.
--
-- ─── 1. EVERY SALES ACTION WAS AUDITED WITH A NULL ACTOR ──────────────
--
--  The LeadOps RPCs write `auth.uid()` into `audit_log.actor_id`. A
--  `/sales` caller has no Supabase session — that is the whole design of
--  217 — so `auth.uid()` is NULL and the log could say what and when and
--  never who.
--
--  ⚠️  THE FIX IS A NEW COLUMN, NOT A VALUE IN `actor_id`.
--
--      `audit_log.actor_id` is `uuid references public.profiles(id)` and
--      it means "the platform user who did this". A sales operator is not
--      a profile: they hold no `role_memberships` row, they cannot be
--      resolved by username, and nothing in the product can render them.
--      Putting a string there is impossible, and inventing a synthetic
--      profile row to hold one would corrupt the meaning of a column
--      every other feature reads — and would show up in person-pickers.
--
--      So `actor_label text`, nullable, with a comment saying exactly what
--      it is: a name a CREDENTIAL GATE verified, not a platform identity.
--      A reader who sees `actor_id IS NULL AND actor_label = 'asha'` knows
--      both facts and cannot confuse them.
--
--  ⚠️  ADDING A COLUMN DOES NOT FIGHT THE APPEND-ONLY TRIGGER. 004's
--      `trg_audit_no_update` / `trg_audit_no_delete` are `for each row`
--      triggers on UPDATE and DELETE. `alter table … add column` fires
--      neither, and nothing below UPDATEs an audit row — the label is
--      written by the INSERT that creates the row, inside the same
--      transaction as the mutation it describes. A design that stamped the
--      label afterwards would have needed an UPDATE and could not exist.
--
--  ⚠️  `actor_role` BECOMES 'sales' ON THESE ROWS, NOT 'admin'.
--
--      215 wrote 'admin' because LeadOps then had an admin scope. 217 took
--      it out of the admin model entirely, so 'admin' is now the same
--      shape of lie the NULL actor was. Nothing reads `actor_role` as a
--      filter (checked: the only consumers are `auditRepo.list`, which
--      filters on `action`, and the row mapper), so this is safe to
--      correct.
--
-- ─── AND REVOCATION, BECAUSE IT IS THE SAME DEFECT ────────────────────
--
--  With one shared username there is only one value "who" could ever
--  resolve to, so a per-action name is worth nothing until there are
--  per-person credentials. That half lives in `src/lib/sales/auth.ts`
--  (`SALES_LOGIN_USERS`, a list of `username:scryptHash` pairs, each
--  revocable on its own). This file is the half that RECORDS the name the
--  gate verified, and it is deliberately incurious about how: the column
--  comment says "gate-verified", and the value arrives as a parameter on
--  functions only `service_role` may execute.
--
-- ─── 2. THE INGESTION RUN WAS AN INLINE FAN-OUT ───────────────────────
--
--  `POST /api/sales/runs` called up to twelve external APIs inside a
--  request handler. It is now an ENQUEUE, and the work happens on the
--  cron rail (`POST /api/cron/sales-runs`, `Authorization: Bearer
--  $CRON_SECRET`, fails closed when the secret is unset).
--
--  That needs three things from the database and no more:
--
--    · a `queued` status on `lead_ingestion_runs`
--    · `leadops_enqueue_run`, which creates a run and does nothing else
--    · `leadops_claim_runs`, which hands a batch to exactly one worker
--
--  ⚠️  THE CLAIM IS THE `claim_integration_events` PATTERN (060, FIXED IN
--      171), FOR THE REASON 171 GIVES.
--
--      A candidate CTE with `for update skip locked`, feeding an UPDATE in
--      a second CTE. PGlite is single-connection so a race cannot be
--      DEMONSTRATED here, but `skip locked` is what makes two workers
--      claim disjoint sets rather than both claiming the same run and
--      ingesting it twice.
--
--      060's own defect is the thing to avoid while writing it: it did
--      `set attempts = attempts + 1` where `attempts` was also an OUTPUT
--      PARAMETER name, raised 42702, and no batch could ever be claimed.
--      `create function` never resolves identifiers, so it applied
--      cleanly and was incapable of running for months.
--
--      Two defences here. First, `leadops_claim_runs` `returns jsonb`, so
--      it has no output names at all and the whole 42702 family is
--      unreachable — 215's reads are all jsonb for exactly this reason.
--      Second, every column reference in the claim is qualified anyway.
--
--  ⚠️  208's LESSON APPLIES TOO: `for update` cannot lock the nullable
--      side of an outer join. The candidate CTE here selects from ONE
--      table with no join at all.
--
-- ─── WHY SIX FUNCTIONS ARE RE-DECLARED, AND THE RISK IN DOING IT ──────
--
--  The label has to reach the audit INSERT, and those INSERTs are inside
--  the function bodies. There is no way to stamp it from outside:
--
--    · an UPDATE afterwards is refused by the append-only trigger;
--    · a session GUC set by a previous statement does not survive, because
--      each PostgREST `.rpc()` is its own transaction and the pglite
--      bridge wraps every call in its own `withSession` transaction.
--
--  So the six LeadOps functions that write an audit row gain a trailing
--  `p_actor_label text default null` and are re-declared in full.
--
--  ⚠️  175 IS THE STANDING WARNING ABOUT THIS OPERATION. `create or
--      replace` does not merge: the last definition wins whole, and 175
--      silently zeroed the platform fee by re-declaring a function from an
--      older copy of its body. Every body below is 215's body verbatim —
--      217 changed none of them, only their grants — with exactly two
--      edits: the new parameter, and `actor_label` plus `'sales'` in the
--      audit INSERT. The probe at the foot re-asserts the BEHAVIOUR of
--      each one, not merely that it applies.
--
--  ⚠️  `leadops_log_outreach` CALLS `leadops_suppress_lead`, AND THAT CALL
--      IS WHY THE ARITY CHANGE IS DANGEROUS. plpgsql resolves a call only
--      when the statement executes, so changing the callee's signature
--      without changing the caller produces a function that applies
--      cleanly and raises 42883 on the one branch nobody exercises. Both
--      are re-declared together and the probe drives `do_not_contact`
--      end to end, which is the branch that makes the call.
--
-- ─── THE PROBE ────────────────────────────────────────────────────────
--
--  Every function this file defines is CALLED to completion against rows
--  it created itself, its behaviour is asserted, and the block ends in a
--  deliberate lower-case `raise` its own handler catches so the implicit
--  savepoint unwinds the lot. Nothing is deleted: 211 tidied up with a
--  DELETE and fired a referential action into an immutability trigger.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  1. THE AUDIT COLUMN
-- ═══════════════════════════════════════════════════════════════════════
alter table public.audit_log
  add column actor_label text
  check (actor_label is null or length(btrim(actor_label)) between 1 and 120);

comment on column public.audit_log.actor_label is
  'A name a CREDENTIAL GATE verified - today only the /sales operator, whose username is carried inside an HMAC-signed cookie minted after the password check. It is NOT a platform identity: there is no profile, no role membership and nothing to join to. actor_id stays NULL for these rows, deliberately, because that column is a uuid FK to profiles and means "the platform user who did this". Read the two together: actor_id NULL with actor_label set means a gated operator, not a platform user.';

create index idx_audit_actor_label on public.audit_log (actor_label, created_at desc)
  where actor_label is not null;

-- ═══════════════════════════════════════════════════════════════════════
--  2. A RUN CAN BE QUEUED
-- ═══════════════════════════════════════════════════════════════════════
alter table public.lead_ingestion_runs
  add column claimed_at         timestamptz,
  add column lock_token         uuid,
  add column attempts           int not null default 0,
  add column requested_by_label text;

alter table public.lead_ingestion_runs
  add constraint lead_ingestion_runs_attempts_nonneg check (attempts >= 0);

/**
 * ⚠️  THE STATUS CHECK IS FOUND BY CATALOGUE, NOT BY GUESSED NAME.
 *
 *     215 wrote the constraint inline, so Postgres named it. The
 *     conventional name is `lead_ingestion_runs_status_check` and almost
 *     certainly is that - but a `drop constraint if exists` against a
 *     guessed name is a SILENT NO-OP when the guess is wrong, and the old
 *     three-value CHECK would then survive alongside the new one and
 *     refuse every queued run. Looking it up cannot be wrong, and the
 *     probe asserts a queued run is insertable either way.
 */
do $$
declare v_name text;
begin
  for v_name in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.lead_ingestion_runs'::regclass
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%status%'
  loop
    execute format('alter table public.lead_ingestion_runs drop constraint %I', v_name);
  end loop;
end $$;

alter table public.lead_ingestion_runs
  add constraint lead_ingestion_runs_status_check
  check (status in ('queued','running','success','failed'));

comment on column public.lead_ingestion_runs.status is
  'queued -> running -> success | failed. A run is created queued by leadops_enqueue_run and flipped to running by leadops_claim_runs, which is the only thing allowed to start work on it. success/failed are written by leadops_finish_run, and failed means EVERY source failed - a run that lost one source of twelve is a success carrying a named error.';
comment on column public.lead_ingestion_runs.started_at is
  'When the run was CREATED, which since 218 is when it was QUEUED. The moment work actually began is claimed_at.';
comment on column public.lead_ingestion_runs.claimed_at is
  'When a worker claimed this run. Also the staleness clock: a run left running for more than fifteen minutes is re-claimable, because a worker that died mid-run must not strand it forever.';
comment on column public.lead_ingestion_runs.lock_token is
  'Which claim batch owns this run. Diagnostic rather than enforcement - the enforcement is `for update skip locked` inside leadops_claim_runs.';
comment on column public.lead_ingestion_runs.attempts is
  'How many times this run has been claimed. Capped: a run that has been claimed five times without finishing is marked failed rather than re-claimed forever.';
comment on column public.lead_ingestion_runs.requested_by_label is
  'The gate-verified /sales operator who queued this run. Same meaning and same caveats as audit_log.actor_label: a credential name, never a platform identity.';

-- A queued run is a tiny fraction of the table, so the index that finds
-- one is partial. Ordered by started_at, which is the claim order.
create index idx_lead_runs_queued on public.lead_ingestion_runs (started_at)
  where status = 'queued';

-- ═══════════════════════════════════════════════════════════════════════
--  3. ENQUEUE
-- ═══════════════════════════════════════════════════════════════════════
--  Deliberately a SEPARATE function from `leadops_start_run` rather than a
--  flag on it. The push paths (an authorised import, a signed webhook)
--  already hold their signals and have nothing to fan out to, so they
--  legitimately start a run that is `running` from the first instant.
--  Making one function do both would mean every caller passes an initial
--  status, which is one more thing to get wrong on the path that matters.
create or replace function public.leadops_enqueue_run(
  p_source_ids     uuid[],
  p_target_persona text,
  p_reason         text,
  p_actor_label    text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_id        uuid;
  v_ids       uuid[];
  v_platforms text[] := '{}'::text[];
  v_n         int;
  v_disabled  text;
  v_persona   text := coalesce(nullif(p_target_persona, ''), 'unknown');
  v_label     text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  if p_source_ids is null or array_length(p_source_ids, 1) is null then
    raise exception 'VALIDATION_FAILED: choose at least one source to search';
  end if;

  v_ids := array(select distinct unnest(p_source_ids));

  select count(*), coalesce(array_agg(distinct s.platform), '{}'::text[])
    into v_n, v_platforms
  from public.lead_sources s where s.id = any (v_ids);

  if v_n <> cardinality(v_ids) then
    raise exception 'NOT_FOUND: one of those sources does not exist';
  end if;

  /**
   * ⚠️  THE KILL SWITCH IS CHECKED AT ENQUEUE *AND* AT EXECUTION, AND
   *     BOTH ARE LOAD-BEARING.
   *
   *     Here, so the operator is told at the moment they ask rather than
   *     discovering it in a run report minutes later. And again in the
   *     worker, because a source can be switched off in the gap between
   *     queueing and claiming - which is precisely when somebody switches
   *     one off, having seen it misbehave.
   */
  select s.label into v_disabled
  from public.lead_sources s
  where s.id = any (v_ids) and not s.enabled
  limit 1;

  if v_disabled is not null then
    raise exception 'SOURCE_DISABLED: % is configured but not approved to run', v_disabled;
  end if;

  insert into public.lead_ingestion_runs
    (source_ids, platforms, target_persona, status, started_by, requested_by_label)
  values
    (v_ids, v_platforms, v_persona, 'queued', auth.uid(), v_label)
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (auth.uid(), v_label, 'sales', 'leadops.run_queued', 'lead_run', v_id::text,
     nullif(btrim(coalesce(p_reason, '')), ''),
     jsonb_build_object('platforms', to_jsonb(v_platforms),
                        'targetPersona', v_persona,
                        'sourceCount', v_n));

  return jsonb_build_object(
    'runId', v_id,
    'platforms', to_jsonb(v_platforms),
    'targetPersona', v_persona,
    'status', 'queued');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  4. CLAIM
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.leadops_claim_runs(p_limit int default 5)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_token uuid := gen_random_uuid();
  v_rows  jsonb;
begin
  perform public.leadops_require_growth();

  /**
   * ⚠️  ABANDON BEFORE CLAIMING, OR A POISON RUN IS CLAIMED FOREVER.
   *
   *     A run whose connector throws on every attempt would otherwise sit
   *     in the queue being re-claimed on every sweep, quietly consuming
   *     the batch and starving the runs behind it. Five attempts, then it
   *     is failed and SAYS so - a stalled run nobody can see is worse than
   *     a failed one somebody can.
   */
  update public.lead_ingestion_runs r
     set status      = 'failed',
         finished_at = now(),
         error       = coalesce(r.error, 'Abandoned: claimed five times without finishing.')
   where r.status = 'queued'
     and r.attempts >= 5;

  with candidates as (
    select r.id
      from public.lead_ingestion_runs r
     where r.attempts < 5
       and (
         r.status = 'queued'
         -- A worker that died mid-run must not strand its run. Fifteen
         -- minutes is far longer than any bounded twelve-source fan-out.
         or (r.status = 'running'
             and r.claimed_at is not null
             and r.claimed_at < now() - interval '15 minutes')
       )
     order by r.started_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 5), 20))
  ), claimed as (
    update public.lead_ingestion_runs r
       -- ⚠️  `r.attempts`, NEVER bare `attempts`. This function returns
       --     jsonb so there are no output names to collide with, but 060
       --     is what unqualified references cost and the habit is cheap.
       set status     = 'running',
           claimed_at = now(),
           lock_token = v_token,
           attempts   = r.attempts + 1
      from candidates c
     where r.id = c.id
    returning r.id            as run_id,
              r.source_ids    as source_ids,
              r.target_persona as target_persona,
              r.attempts      as attempts,
              r.requested_by_label as requested_by_label
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'runId',            c.run_id,
           'sourceIds',        to_jsonb(c.source_ids),
           'targetPersona',    c.target_persona,
           'attempts',         c.attempts,
           'requestedByLabel', c.requested_by_label,
           'lockToken',        v_token)), '[]'::jsonb)
    into v_rows
  from claimed c;

  return jsonb_build_object('lockToken', v_token, 'runs', v_rows);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  5. THE SIX AUDIT-WRITING FUNCTIONS, RE-DECLARED WITH THE LABEL
-- ═══════════════════════════════════════════════════════════════════════
--  Each is dropped by its OLD signature and recreated with a trailing
--  `p_actor_label text default null`. Dropped rather than replaced because
--  adding a parameter creates a new function rather than replacing the old
--  one, and leaving both would make a call with the original argument list
--  ambiguous ("function is not unique") - or worse, resolve to the old
--  body and silently write no label at all.
--
--  The default is what lets the internal 3-argument call inside
--  `leadops_log_outreach` keep compiling, and what makes the change safe
--  for any caller that has not been updated yet: it writes no label rather
--  than failing.

-- ── 5a. Sources ───────────────────────────────────────────────────────
drop function if exists public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text);

create or replace function public.leadops_upsert_source(
  p_source_id uuid,
  p_platform text,
  p_connector text,
  p_auth_mode text,
  p_label text,
  p_persona_hint text,
  p_authorisation_note text,
  p_config jsonb,
  p_secret_ref text,
  p_retention_days int,
  p_enabled boolean,
  p_reason text,
  p_actor_label text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_before jsonb;
  v_after  jsonb;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_label  text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  if v_reason is null then
    raise exception 'REASON_REQUIRED: say why this source is being configured';
  end if;
  if nullif(btrim(coalesce(p_authorisation_note, '')), '') is null then
    raise exception 'VALIDATION_FAILED: a source needs a written note saying what authorises us to read it';
  end if;

  if p_source_id is null then
    insert into public.lead_sources (
      platform, connector, auth_mode, label, persona_hint,
      authorisation_note, config, secret_ref, retention_days, enabled, created_by
    ) values (
      p_platform, p_connector, p_auth_mode, btrim(p_label),
      coalesce(p_persona_hint, 'unknown'), btrim(p_authorisation_note),
      coalesce(p_config, '{}'::jsonb), nullif(btrim(coalesce(p_secret_ref, '')), ''),
      coalesce(p_retention_days, 180), coalesce(p_enabled, false), v_uid
    )
    returning id into v_id;
  else
    select to_jsonb(s) into v_before from public.lead_sources s where s.id = p_source_id;
    if v_before is null then
      raise exception 'NOT_FOUND: no such lead source';
    end if;

    update public.lead_sources s
       set label              = coalesce(btrim(p_label), s.label),
           persona_hint       = coalesce(p_persona_hint, s.persona_hint),
           authorisation_note = btrim(p_authorisation_note),
           config             = coalesce(p_config, s.config),
           secret_ref         = coalesce(nullif(btrim(coalesce(p_secret_ref, '')), ''), s.secret_ref),
           retention_days     = coalesce(p_retention_days, s.retention_days),
           enabled            = coalesce(p_enabled, s.enabled)
     where s.id = p_source_id;
    v_id := p_source_id;
  end if;

  select to_jsonb(s) into v_after from public.lead_sources s where s.id = v_id;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, v_label, 'sales',
     case when p_source_id is null then 'leadops.source_created' else 'leadops.source_updated' end,
     'lead_source', v_id::text, v_reason,
     jsonb_build_object('before', v_before, 'after', v_after));

  return jsonb_build_object('sourceId', v_id, 'enabled', (v_after ->> 'enabled')::boolean);
end;
$$;

-- ── 5b. Starting a run synchronously (the push paths) ─────────────────
drop function if exists public.leadops_start_run(uuid[],text,text);

create or replace function public.leadops_start_run(
  p_source_ids uuid[],
  p_target_persona text,
  p_reason text,
  p_actor_label text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_id        uuid;
  v_ids       uuid[];
  v_platforms text[] := '{}'::text[];
  v_n         int;
  v_disabled  text;
  v_persona   text := coalesce(nullif(p_target_persona, ''), 'unknown');
  v_label     text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  if p_source_ids is null or array_length(p_source_ids, 1) is null then
    raise exception 'VALIDATION_FAILED: choose at least one source to search';
  end if;

  -- Deduplicated first: the same source twice in one selection is a
  -- client mistake, not a reason to refuse, and leaving it would make
  -- the count check below fire on a perfectly valid request.
  v_ids := array(select distinct unnest(p_source_ids));

  select count(*), coalesce(array_agg(distinct s.platform), '{}'::text[])
    into v_n, v_platforms
  from public.lead_sources s where s.id = any (v_ids);

  if v_n <> cardinality(v_ids) then
    raise exception 'NOT_FOUND: one of those sources does not exist';
  end if;

  select s.label into v_disabled
  from public.lead_sources s
  where s.id = any (v_ids) and not s.enabled
  limit 1;

  if v_disabled is not null then
    raise exception 'SOURCE_DISABLED: % is configured but not approved to run', v_disabled;
  end if;

  insert into public.lead_ingestion_runs
    (source_ids, platforms, target_persona, started_by, requested_by_label)
  values
    (v_ids, v_platforms, v_persona, v_uid, v_label)
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, v_label, 'sales', 'leadops.run_started', 'lead_run', v_id::text,
     nullif(btrim(coalesce(p_reason, '')), ''),
     jsonb_build_object('platforms', to_jsonb(v_platforms),
                        'targetPersona', v_persona,
                        'sourceCount', v_n));

  return jsonb_build_object(
    'runId', v_id,
    'platforms', to_jsonb(v_platforms),
    'targetPersona', v_persona);
end;
$$;

-- ── 5c. Finishing a run ───────────────────────────────────────────────
drop function if exists public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb);

create or replace function public.leadops_finish_run(
  p_run_id   uuid,
  p_status   text,
  p_inserted int,
  p_skipped  int,
  p_merged   int,
  p_error    text,
  p_cursors  jsonb,
  p_actor_label text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_run   public.lead_ingestion_runs%rowtype;
  v_key   text;
  v_label text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  -- `queued` is deliberately NOT accepted here. Finishing a run back into
  -- the queue would let a worker loop on it, and re-queueing is a
  -- different intent that nothing asks for.
  if p_status is null or p_status not in ('running','success','failed') then
    raise exception 'VALIDATION_FAILED: a run is running, success or failed';
  end if;

  select * into v_run from public.lead_ingestion_runs r where r.id = p_run_id;
  if not found then
    raise exception 'NOT_FOUND: no such run';
  end if;

  update public.lead_ingestion_runs r
     set status         = p_status,
         inserted_count = greatest(0, coalesce(p_inserted, 0)),
         skipped_count  = greatest(0, coalesce(p_skipped, 0)),
         merged_count   = greatest(0, coalesce(p_merged, 0)),
         error          = nullif(btrim(coalesce(p_error, '')), ''),
         finished_at    = case when p_status = 'running' then null else now() end
   where r.id = p_run_id;

  update public.lead_sources s
     set last_run_at     = now(),
         last_success_at = case when p_status = 'success' then now() else s.last_success_at end,
         last_error      = case when p_status = 'failed'
                                then nullif(btrim(coalesce(p_error, '')), '')
                                else null end
   where s.id = any (v_run.source_ids);

  for v_key in select jsonb_object_keys(coalesce(p_cursors, '{}'::jsonb))
  loop
    update public.lead_sources s
       set cursor_token = nullif(btrim(coalesce(p_cursors ->> v_key, '')), '')
     where s.id::text = v_key and s.id = any (v_run.source_ids);
  end loop;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, v_label, 'sales', 'leadops.run_finished', 'lead_run', p_run_id::text, null,
     jsonb_build_object('status', p_status,
                        'inserted', coalesce(p_inserted, 0),
                        'skipped', coalesce(p_skipped, 0),
                        'merged', coalesce(p_merged, 0),
                        -- Who ASKED for the run, carried onto the row that
                        -- records how it ended. The label above is the
                        -- worker; these are not the same person and the
                        -- log should not pretend they are.
                        'requestedByLabel', v_run.requested_by_label));

  return jsonb_build_object('runId', p_run_id, 'status', p_status);
end;
$$;

-- ── 5d. Assignment ────────────────────────────────────────────────────
drop function if exists public.leadops_assign(uuid,uuid,text);

create or replace function public.leadops_assign(
  p_lead_id uuid,
  p_owner_user_id uuid,
  p_reason text,
  p_actor_label text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_before jsonb;
  v_after  jsonb;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_label  text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  if v_reason is null then
    raise exception 'REASON_REQUIRED: say why this lead is being assigned';
  end if;

  select to_jsonb(l) into v_before from public.crm_leads l where l.id = p_lead_id;
  if v_before is null then
    raise exception 'NOT_FOUND: no such lead';
  end if;
  if (v_before ->> 'suppressed')::boolean then
    raise exception 'LEAD_SUPPRESSED: this person asked not to be contacted again';
  end if;

  update public.crm_leads l set owner_user_id = p_owner_user_id where l.id = p_lead_id;
  select to_jsonb(l) into v_after from public.crm_leads l where l.id = p_lead_id;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, v_label, 'sales', 'leadops.lead_assigned', 'crm_lead', p_lead_id::text, v_reason,
     jsonb_build_object('from', v_before ->> 'owner_user_id', 'to', p_owner_user_id));

  return jsonb_build_object('leadId', p_lead_id, 'ownerUserId', v_after ->> 'owner_user_id');
end;
$$;

-- ── 5e. The opt-out ───────────────────────────────────────────────────
--  Declared BEFORE `leadops_log_outreach`, which calls it, so the drop and
--  the recreate cannot interleave badly. plpgsql resolves the call at
--  execution time either way, but a reader should not have to know that.
drop function if exists public.leadops_suppress_lead(uuid,text,text);

create or replace function public.leadops_suppress_lead(
  p_lead_id uuid,
  p_reason  text,
  p_source  text,
  p_actor_label text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_src    text := coalesce(nullif(p_source, ''), 'unknown');
  v_also   int  := 0;
  v_label  text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  if v_reason is null then
    raise exception 'REASON_REQUIRED: record what they actually said';
  end if;

  perform 1 from public.crm_leads l where l.id = p_lead_id;
  if not found then
    raise exception 'NOT_FOUND: no such lead';
  end if;

  update public.crm_leads l
     set suppressed = true,
         suppressed_at = coalesce(l.suppressed_at, now()),
         suppression_reason = v_reason,
         suppression_source = v_src,
         stage = 'suppressed',
         owner_user_id = null
   where l.id = p_lead_id;

  with routes as (
    select c.dedupe_key from public.lead_contacts c
     where c.lead_id = p_lead_id and c.dedupe_key is not null
  ), siblings as (
    select distinct c.lead_id from public.lead_contacts c
      join routes r on r.dedupe_key = c.dedupe_key
     where c.lead_id <> p_lead_id
  )
  update public.crm_leads l
     set suppressed = true,
         suppressed_at = coalesce(l.suppressed_at, now()),
         suppression_reason = v_reason,
         suppression_source = 'shares_a_contact_route',
         stage = 'suppressed',
         owner_user_id = null
   where l.id in (select s.lead_id from siblings s)
     and not l.suppressed;

  get diagnostics v_also = row_count;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, v_label, 'sales', 'leadops.lead_suppressed', 'crm_lead', p_lead_id::text, v_reason,
     jsonb_build_object('source', v_src, 'alsoSuppressed', v_also));

  return jsonb_build_object(
    'leadId', p_lead_id, 'suppressed', true, 'alsoSuppressed', v_also);
end;
$$;

-- ── 5f. Outreach ──────────────────────────────────────────────────────
drop function if exists public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz);

create or replace function public.leadops_log_outreach(
  p_lead_id   uuid,
  p_channel   text,
  p_direction text,
  p_outcome   text,
  p_started_at timestamptz,
  p_ended_at  timestamptz,
  p_notes     text,
  p_next_action_at timestamptz,
  p_recording_url  text,
  p_recording_consent_at timestamptz,
  p_actor_label text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_id    uuid;
  v_lead  public.crm_leads%rowtype;
  v_dir   text := coalesce(nullif(p_direction, ''), 'outbound');
  v_label text := nullif(btrim(coalesce(p_actor_label, '')), '');
begin
  perform public.leadops_require_growth();

  select * into v_lead from public.crm_leads l where l.id = p_lead_id;
  if not found then
    raise exception 'NOT_FOUND: no such lead';
  end if;

  -- Said here as well as in the CHECK, because a constraint violation
  -- surfaces as a 500 with a constraint name in it, and this is a
  -- refusal the person on the screen needs to understand.
  if p_recording_url is not null and p_recording_consent_at is null then
    raise exception 'RECORDING_CONSENT_REQUIRED: a recording cannot be attached without the moment consent was captured';
  end if;

  insert into public.lead_outreach (
    lead_id, actor_user_id, channel, direction, outcome, started_at, ended_at,
    notes, next_action_at, recording_url, recording_consent_at
  ) values (
    p_lead_id, v_uid, p_channel, v_dir, p_outcome,
    coalesce(p_started_at, now()), p_ended_at,
    nullif(btrim(coalesce(p_notes, '')), ''), p_next_action_at,
    nullif(btrim(coalesce(p_recording_url, '')), ''), p_recording_consent_at
  )
  returning id into v_id;

  if p_outcome = 'do_not_contact' then
    -- ⚠️  THE LABEL IS PASSED ON. Without this the suppression - the one
    --     action in this module that a person may later ask us to justify
    --     - would be the only one recorded with no operator at all.
    perform public.leadops_suppress_lead(
      p_lead_id, 'They asked not to be contacted again.', 'said_so_on_a_call', v_label);
  elsif p_outcome = 'converted' then
    update public.crm_leads l
       set stage = 'converted', positive_engagement = 1, last_contacted_at = now()
     where l.id = p_lead_id;
  elsif p_outcome in ('interested','callback') then
    update public.crm_leads l
       set stage = 'qualified',
           positive_engagement = greatest(l.positive_engagement, 0.8),
           last_contacted_at = now()
     where l.id = p_lead_id;
  elsif p_outcome = 'connected' then
    update public.crm_leads l
       set stage = 'contacted',
           positive_engagement = greatest(l.positive_engagement, 0.5),
           last_contacted_at = now()
     where l.id = p_lead_id;
  else
    update public.crm_leads l set last_contacted_at = now() where l.id = p_lead_id;
  end if;

  update public.lead_contacts c set last_used_at = now()
   where c.lead_id = p_lead_id
     and c.kind = case p_channel
                    when 'call' then 'phone'
                    when 'sms'  then 'phone'
                    else p_channel
                  end;

  insert into public.audit_log
    (actor_id, actor_label, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, v_label, 'sales', 'leadops.outreach_logged', 'crm_lead', p_lead_id::text, null,
     jsonb_build_object('outreachId', v_id, 'channel', p_channel,
                        'direction', v_dir, 'outcome', p_outcome,
                        'recorded', p_recording_url is not null));

  return jsonb_build_object('outreachId', v_id, 'outcome', p_outcome);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  6. GRANTS — SERVICE ROLE ONLY, EXACTLY AS 217 LEFT THEM
-- ═══════════════════════════════════════════════════════════════════════
--  A dropped function takes its grants with it, so every recreated
--  signature is re-locked here. 217's reasoning is unchanged: the body's
--  `leadops_require_sales_gate` refuses any JWT-bearing caller, and these
--  revokes are the layer underneath, where PostgreSQL refuses before a
--  line of plpgsql runs.
revoke all on function public.leadops_enqueue_run(uuid[],text,text,text) from public, anon, authenticated;
grant execute on function public.leadops_enqueue_run(uuid[],text,text,text) to service_role;

revoke all on function public.leadops_claim_runs(integer) from public, anon, authenticated;
grant execute on function public.leadops_claim_runs(integer) to service_role;

revoke all on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text,text) from public, anon, authenticated;
grant execute on function public.leadops_upsert_source(uuid,text,text,text,text,text,text,jsonb,text,integer,boolean,text,text) to service_role;

revoke all on function public.leadops_start_run(uuid[],text,text,text) from public, anon, authenticated;
grant execute on function public.leadops_start_run(uuid[],text,text,text) to service_role;

revoke all on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb,text) to service_role;

revoke all on function public.leadops_assign(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.leadops_assign(uuid,uuid,text,text) to service_role;

revoke all on function public.leadops_suppress_lead(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.leadops_suppress_lead(uuid,text,text,text) to service_role;

revoke all on function public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz,text) from public, anon, authenticated;
grant execute on function public.leadops_log_outreach(uuid,text,text,text,timestamptz,timestamptz,text,timestamptz,text,timestamptz,text) to service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  7. THE PROBE
-- ═══════════════════════════════════════════════════════════════════════
--  Applying proves nothing about a body: eight functions in this
--  repository have applied cleanly and been incapable of running (164,
--  065, 117, 060, 125, 207, 211). So every function above is CALLED to
--  completion, on rows this block creates, and the RESULT is asserted.
--
--  It ends in a deliberate lower-case `raise` caught by its own handler,
--  so the implicit savepoint undoes every write. Nothing is DELETEd - 211
--  tidied up with a delete and fired a referential action into an
--  immutability trigger.
do $$
declare
  v_youtube uuid;
  v_reddit  uuid;
  v_run     uuid;
  v_run2    uuid;
  v_lead    uuid;
  v_other   uuid;
  v_result  jsonb;
  v_claim   jsonb;
  v_raised  text;
  v_n       int;
  v_label   text;
begin
  begin
    -- ── 1. The guard still passes with no JWT. Everything below depends
    --       on it, and 217's own probe makes the same check first.
    perform public.leadops_require_sales_gate();
    perform public.leadops_require_growth();

    -- ── 2. The audit column exists, is nullable, and is NOT the uuid FK.
    --       A migration that added it to the wrong table or the wrong type
    --       would apply perfectly and be useless.
    if not exists (
      select 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'audit_log'
         and column_name = 'actor_label' and data_type = 'text'
         and is_nullable = 'YES')
    then
      raise exception '218: audit_log.actor_label is missing, not text, or not nullable';
    end if;

    -- ── 3. Two sources, one disabled then enabled. Exercises BOTH
    --       branches of the re-declared upsert, and its label.
    v_result := public.leadops_upsert_source(
      null::uuid, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 218 youtube', 'learner',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, false, 'probe', 'probe-operator');
    v_youtube := (v_result ->> 'sourceId')::uuid;
    if v_youtube is null then
      raise exception '218: leadops_upsert_source returned no id';
    end if;
    if (v_result ->> 'enabled')::boolean is not false then
      raise exception '218: a new source must still default to disabled';
    end if;

    select a.actor_label into v_label
      from public.audit_log a
     where a.action = 'leadops.source_created' and a.entity_id = v_youtube::text;
    if coalesce(v_label, '') <> 'probe-operator' then
      raise exception '218: the source_created audit row did not record the operator (got %)',
        coalesce(v_label, '<null>');
    end if;
    if (select a.actor_id from public.audit_log a
         where a.action = 'leadops.source_created' and a.entity_id = v_youtube::text)
       is not null then
      raise exception '218: actor_id must stay NULL - a sales operator is not a profile';
    end if;
    if (select a.actor_role from public.audit_log a
         where a.action = 'leadops.source_created' and a.entity_id = v_youtube::text)
       <> 'sales' then
      raise exception '218: a LeadOps audit row must no longer claim actor_role=admin';
    end if;

    -- An omitted label must be NULL rather than an empty string, or
    -- "unattributed" and "attributed to nobody" become indistinguishable.
    v_result := public.leadops_upsert_source(
      null::uuid, 'reddit', 'reddit_search', 'oauth',
      'Probe source 218 reddit', 'mentor',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, true, 'probe');
    v_reddit := (v_result ->> 'sourceId')::uuid;
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.source_created' and a.entity_id = v_reddit::text)
       is not null then
      raise exception '218: an omitted label must be NULL, not blank';
    end if;

    -- ── 4. A DISABLED SOURCE CANNOT BE QUEUED. The kill switch has to
    --       work at the enqueue door too, or a switched-off source is only
    --       stopped minutes later by the worker.
    v_raised := null;
    begin
      perform public.leadops_enqueue_run(array[v_youtube], 'learner', 'probe', 'probe-operator');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'SOURCE_DISABLED%' then
      raise exception '218: a disabled source was allowed onto the queue';
    end if;

    v_result := public.leadops_upsert_source(
      v_youtube, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 218 youtube', 'learner',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, true, 'probe', 'probe-operator');
    if (v_result ->> 'enabled')::boolean is not true then
      raise exception '218: the update branch of leadops_upsert_source did not enable the source';
    end if;

    -- A source that does not exist is refused, not silently queued.
    v_raised := null;
    begin
      perform public.leadops_enqueue_run(
        array['00000000-0000-4000-8000-000000000000'::uuid], 'learner', 'probe', 'probe-operator');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'NOT_FOUND%' then
      raise exception '218: an unknown source id was accepted onto the queue';
    end if;

    -- ── 5. ENQUEUE. The whole point of risk 2: the request path creates a
    --       row and calls nobody.
    v_result := public.leadops_enqueue_run(
      array[v_youtube, v_reddit], 'recruiter', 'probe queued run', 'probe-operator');
    v_run := (v_result ->> 'runId')::uuid;
    if v_run is null then
      raise exception '218: leadops_enqueue_run returned no id';
    end if;
    if (v_result ->> 'status') <> 'queued' then
      raise exception '218: an enqueued run did not report itself queued';
    end if;
    if jsonb_array_length(v_result -> 'platforms') <> 2 then
      raise exception '218: a two-platform run did not record two platforms';
    end if;
    if (select r.status from public.lead_ingestion_runs r where r.id = v_run) <> 'queued' then
      raise exception '218: the queued status was not accepted by the CHECK constraint';
    end if;
    if (select r.requested_by_label from public.lead_ingestion_runs r where r.id = v_run)
       <> 'probe-operator' then
      raise exception '218: the run does not name the operator who asked for it';
    end if;
    if (select r.claimed_at from public.lead_ingestion_runs r where r.id = v_run) is not null then
      raise exception '218: an enqueued run must not already be claimed';
    end if;

    -- The CHECK must still REFUSE nonsense, or widening it removed the
    -- guard rather than extending it.
    v_raised := null;
    begin
      update public.lead_ingestion_runs r set status = 'halfway' where r.id = v_run;
    exception when others then
      v_raised := sqlstate;
    end;
    if v_raised is distinct from '23514' then
      raise exception '218: the status CHECK no longer refuses an invalid value (got %)',
        coalesce(v_raised, '<none>');
    end if;

    -- ── 6. CLAIM. This is the statement 060 could never run.
    v_claim := public.leadops_claim_runs(5);
    if jsonb_array_length(v_claim -> 'runs') <> 1 then
      raise exception '218: leadops_claim_runs returned % run(s), expected 1',
        jsonb_array_length(v_claim -> 'runs');
    end if;
    if ((v_claim -> 'runs' -> 0) ->> 'runId')::uuid <> v_run then
      raise exception '218: the claim returned the wrong run';
    end if;
    if jsonb_array_length((v_claim -> 'runs' -> 0) -> 'sourceIds') <> 2 then
      raise exception '218: the claim did not carry both source ids to the worker';
    end if;
    if ((v_claim -> 'runs' -> 0) ->> 'targetPersona') <> 'recruiter' then
      raise exception '218: the claim lost the run target persona';
    end if;
    if ((v_claim -> 'runs' -> 0) ->> 'requestedByLabel') <> 'probe-operator' then
      raise exception '218: the claim lost the operator who asked for the run';
    end if;
    if (select r.status from public.lead_ingestion_runs r where r.id = v_run) <> 'running' then
      raise exception '218: a claimed run was not flipped to running';
    end if;
    if (select r.attempts from public.lead_ingestion_runs r where r.id = v_run) <> 1 then
      raise exception '218: the claim did not increment attempts (060 could not)';
    end if;
    if (select r.lock_token from public.lead_ingestion_runs r where r.id = v_run) is null then
      raise exception '218: a claimed run carries no lock token';
    end if;

    -- ⚠️  AND CLAIMING AGAIN MUST RETURN NOTHING. A claim that re-hands
    --     the same run to the next sweep is how one run gets ingested
    --     twice; this is the assertion that says the flip to `running`
    --     actually took it out of the queue.
    v_claim := public.leadops_claim_runs(5);
    if jsonb_array_length(v_claim -> 'runs') <> 0 then
      raise exception '218: a run already claimed was handed out a second time';
    end if;

    -- ── 7. Ingest into the claimed run, exactly as the worker will.
    v_result := public.leadops_ingest_signal(
      v_run, v_youtube, 'probe-signal-218-a', 'probe-identity-218-youtube-001',
      now() - interval '1 hour',
      'Hiring for a BPSC coaching role. Looking for a mentor to run a batch.',
      'Probe Person 218', 'probeperson218', 'https://example.org/probeperson218',
      'https://example.org/probeperson218/1', null::text,
      jsonb_build_array(jsonb_build_object('kind','email','value','probe218@example.org',
                                           'consentBasis','they_told_us')),
      jsonb_build_array(jsonb_build_object('domain','government-exams','confidence',0.8,
                                           'evidence', jsonb_build_array('bpsc'))),
      '{}'::jsonb);
    v_lead := (v_result ->> 'leadId')::uuid;
    if v_lead is null then
      raise exception '218: ingestion into a claimed run produced no lead';
    end if;

    perform public.leadops_apply_score(
      v_lead, 61, 'medium', 'probe',
      jsonb_build_array(jsonb_build_object('label','Recent activity','contribution',18)));

    -- ── 8. Assignment, with the label.
    perform public.leadops_assign(v_lead, null::uuid, 'probe assignment', 'probe-operator');
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.lead_assigned' and a.entity_id = v_lead::text)
       <> 'probe-operator' then
      raise exception '218: leadops_assign did not record the operator';
    end if;

    -- ── 9. Outreach, with the label, on the ordinary branch.
    perform public.leadops_log_outreach(
      v_lead, 'call', 'outbound', 'connected', now(), now(), 'probe',
      null::timestamptz, null::text, null::timestamptz, 'probe-operator');
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.outreach_logged' and a.entity_id = v_lead::text
         order by a.id desc limit 1)
       <> 'probe-operator' then
      raise exception '218: leadops_log_outreach did not record the operator';
    end if;

    -- A recording with no consent timestamp is still refused. Re-asserted
    -- because the body was re-declared and 175 is what happens when a
    -- re-declaration quietly loses a rule.
    v_raised := null;
    begin
      perform public.leadops_log_outreach(
        v_lead, 'call', 'outbound', 'connected', now(), now(), null::text,
        null::timestamptz, 'https://example.org/recording.mp3', null::timestamptz,
        'probe-operator');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'RECORDING_CONSENT_REQUIRED%' then
      raise exception '218: a recording was accepted without captured consent';
    end if;

    -- ── 10. ⚠️  THE ARITY TRAP. `do_not_contact` is the branch where
    --        leadops_log_outreach calls leadops_suppress_lead. plpgsql
    --        resolves that call only when this statement runs, so nothing
    --        before this line would have noticed the callee's signature
    --        changing under it. 215's probe makes the same point for the
    --        same reason.
    v_result := public.leadops_ingest_signal(
      v_run, v_reddit, 'probe-signal-218-b', 'probe-identity-218-reddit-002',
      now() - interval '20 minutes', 'A second person, for the suppression branch.',
      'Probe Other 218', 'probeother218', null::text, null::text, null::text,
      '[]'::jsonb, '[]'::jsonb, '{}'::jsonb);
    v_other := (v_result ->> 'leadId')::uuid;

    perform public.leadops_log_outreach(
      v_other, 'call', 'outbound', 'do_not_contact', now(), now(),
      'Asked us to stop.', null::timestamptz, null::text, null::timestamptz,
      'probe-operator');
    if not (select l.suppressed from public.crm_leads l where l.id = v_other) then
      raise exception '218: a do_not_contact outcome no longer suppresses the lead';
    end if;
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.lead_suppressed' and a.entity_id = v_other::text)
       <> 'probe-operator' then
      raise exception '218: the cascaded suppression lost the operator label';
    end if;

    -- And directly, which is the path the console uses.
    perform public.leadops_suppress_lead(
      v_lead, 'They asked us to stop.', 'said_so_on_a_call', 'probe-operator');
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.lead_suppressed' and a.entity_id = v_lead::text)
       <> 'probe-operator' then
      raise exception '218: leadops_suppress_lead did not record the operator';
    end if;
    if (select l.stage from public.crm_leads l where l.id = v_lead) <> 'suppressed' then
      raise exception '218: suppression no longer pins the stage';
    end if;

    -- ── 11. Finish the claimed run, as the worker will.
    perform public.leadops_finish_run(
      v_run, 'success', 2, 0, 0, null::text,
      jsonb_build_object(v_youtube::text, 'cursor-218'), 'cron:sales-runs');
    if (select r.status from public.lead_ingestion_runs r where r.id = v_run) <> 'success' then
      raise exception '218: leadops_finish_run did not settle the run';
    end if;
    if (select s.cursor_token from public.lead_sources s where s.id = v_youtube) <> 'cursor-218' then
      raise exception '218: leadops_finish_run no longer advances the source cursor';
    end if;
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.run_finished' and a.entity_id = v_run::text)
       <> 'cron:sales-runs' then
      raise exception '218: the run_finished row does not name the worker';
    end if;
    -- The worker is not the person who asked. Both are recorded, separately.
    if (select a.metadata ->> 'requestedByLabel' from public.audit_log a
         where a.action = 'leadops.run_finished' and a.entity_id = v_run::text)
       <> 'probe-operator' then
      raise exception '218: the run_finished row lost who asked for the run';
    end if;

    -- ── 12. THE ABANDON RULE. A run claimed five times without finishing
    --        is failed, not re-claimed forever. Driven by writing
    --        `attempts` directly rather than by looping the claim, so the
    --        assertion is about the rule and not about the loop.
    v_result := public.leadops_enqueue_run(
      array[v_youtube], 'learner', 'probe poison run', 'probe-operator');
    v_run2 := (v_result ->> 'runId')::uuid;
    update public.lead_ingestion_runs r set attempts = 5 where r.id = v_run2;

    v_claim := public.leadops_claim_runs(5);
    if jsonb_array_length(v_claim -> 'runs') <> 0 then
      raise exception '218: a run past its attempt cap was claimed again';
    end if;
    if (select r.status from public.lead_ingestion_runs r where r.id = v_run2) <> 'failed' then
      raise exception '218: a run past its attempt cap was left stalled in the queue';
    end if;
    if (select r.error from public.lead_ingestion_runs r where r.id = v_run2) is null then
      raise exception '218: an abandoned run does not say why';
    end if;

    -- ── 13. A STALE `running` RUN IS RE-CLAIMABLE. Without this a worker
    --        that dies mid-run strands its run forever, and nothing in the
    --        console would ever say so.
    update public.lead_ingestion_runs r
       set status = 'running', claimed_at = now() - interval '30 minutes',
           finished_at = null, attempts = 1
     where r.id = v_run2;
    v_claim := public.leadops_claim_runs(5);
    if jsonb_array_length(v_claim -> 'runs') <> 1 then
      raise exception '218: a run abandoned by a dead worker was not re-claimed';
    end if;
    if (select r.attempts from public.lead_ingestion_runs r where r.id = v_run2) <> 2 then
      raise exception '218: a re-claim did not increment attempts';
    end if;

    -- ── 14. And the synchronous path the webhooks use still works, with
    --        its own label. Re-declared, so re-asserted.
    v_result := public.leadops_start_run(array[v_reddit], 'learner', 'probe push', 'probe-operator');
    if (v_result ->> 'runId') is null then
      raise exception '218: leadops_start_run no longer starts a run';
    end if;
    if (select r.status from public.lead_ingestion_runs r
         where r.id = (v_result ->> 'runId')::uuid) <> 'running' then
      raise exception '218: the push path must start running, not queued';
    end if;
    if (select a.actor_label from public.audit_log a
         where a.action = 'leadops.run_started' and a.entity_id = (v_result ->> 'runId'))
       <> 'probe-operator' then
      raise exception '218: leadops_start_run did not record the operator';
    end if;

    -- ── 15. The reads still work over the widened row shape.
    perform public.leadops_lead_board(null::text, null::text, null::text[], null::text, 10);
    perform public.leadops_lead_detail(v_lead);
    v_result := public.leadops_source_board();
    if jsonb_array_length(v_result -> 'runs') < 3 then
      raise exception '218: the source board does not list the probe runs';
    end if;

    -- ── 16. The label is bounded. A 120-character ceiling exists so an
    --        audit column cannot become a free-text dumping ground.
    v_raised := null;
    begin
      insert into public.audit_log (actor_id, actor_label, actor_role, action)
      values (null, repeat('x', 121), 'sales', 'probe.label_too_long');
    exception when others then
      v_raised := sqlstate;
    end;
    if v_raised is distinct from '23514' then
      raise exception '218: actor_label accepts an unbounded value (got %)',
        coalesce(v_raised, '<none>');
    end if;

    -- ── 17. Undo everything. The handler below swallows this and the
    --        implicit savepoint takes the rows with it.
    raise exception 'probe complete, rolling back';
  exception when others then
    if sqlerrm <> 'probe complete, rolling back' then
      raise exception '218: leadops queue and audit probe failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  -- Belt and braces. A migration that leaves fixtures behind is a defect
  -- whatever else it proved.
  select count(*) into v_n from public.lead_ingestion_runs;
  if v_n <> 0 then
    raise exception '218: the probe left % ingestion run(s) behind', v_n;
  end if;
  select count(*) into v_n from public.crm_leads;
  if v_n <> 0 then
    raise exception '218: the probe left % lead(s) behind', v_n;
  end if;
  select count(*) into v_n from public.lead_sources;
  if v_n <> 0 then
    raise exception '218: the probe left % lead source(s) behind', v_n;
  end if;
  select count(*) into v_n from public.audit_log a where a.actor_label is not null;
  if v_n <> 0 then
    raise exception '218: the probe left % labelled audit row(s) behind', v_n;
  end if;
end $$;
