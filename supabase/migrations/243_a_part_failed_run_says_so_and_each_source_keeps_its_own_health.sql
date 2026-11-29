-- ═══════════════════════════════════════════════════════════════════════
--  243 — A PART-FAILED RUN SAYS SO, AND EACH SOURCE KEEPS ITS OWN RESULT
-- ═══════════════════════════════════════════════════════════════════════
--  Found by the owner's acceptance suite (S3 · campaign acquisition):
--
--    #123  "Partial run shows partial success, not 'all successful'"
--          (mandatory). A run where one source of three failed was stored
--          as `success`: 218's rule only separated ALL-failed from
--          everything else.
--    #48   "Multi-source run audit (per-source success/failure/count)".
--          A run carried one joined error string and run-level counts; how
--          each source did was not recorded anywhere.
--    #122  "Invalid credential → source marked failed with actionable
--          error". `leadops_finish_run` set EVERY source from the RUN's
--          status: a part-failed run that settled as success wiped the
--          failing source's `last_error`, and a failed run stamped the
--          same joined error on all of them. A source never had a health
--          of its own.
--
--  ⚠️  `partial` IS NOT A FAILURE, AND NOTHING HERE MAKES IT ONE. 218's
--      comment stands: a run that lost one source of twelve still
--      delivered eleven sources of leads, and reporting that as failed is
--      how somebody stops trusting the run list. `partial` is the honest
--      third answer: some sources worked, some did not, and each source's
--      own result says which.
--
--  ⚠️  THE OLD CALL SHAPE KEEPS WORKING. `p_source_results` defaults to
--      null, and a null takes exactly 218's path, so a caller that does
--      not report per source behaves as it did — except that it may no
--      longer claim `partial` without saying which source failed.
--
--  ⚠️  NO CREDENTIAL IS EVER STORED HERE. A source's failure carries a
--      KIND (credential, access, rate_limit, …) and an action written by
--      the application ("add a valid key in the server environment"); the
--      connectors already report only an HTTP status, never a response
--      body or a key, and the stored error is bounded to 500 characters.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. The status gains `partial`. Found by catalogue, as 218 did. ─────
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
  check (status in ('queued','running','success','partial','failed'));

comment on column public.lead_ingestion_runs.status is
  'queued -> running -> success | partial | failed (243). success: every source it asked for worked. partial: some worked and some did not; source_results says which. failed: EVERY source failed, or every signal was refused. Written only by leadops_finish_run.';

-- ── 2. How each source did, on the run. ─────────────────────────────────
alter table public.lead_ingestion_runs
  add column if not exists source_results jsonb not null default '[]'::jsonb;

alter table public.lead_ingestion_runs
  add constraint lead_ingestion_runs_source_results_shape
  check (jsonb_typeof(source_results) = 'array' and jsonb_array_length(source_results) <= 100);

comment on column public.lead_ingestion_runs.source_results is
  'One entry per source the run asked for (243): {sourceId, label, status success|failed|skipped, found, inserted, known, refused, error?, kind?, action?}. A cleaned copy made by leadops_finish_run; never a credential.';

-- ── 3. Each source keeps its own health. ────────────────────────────────
alter table public.lead_sources add column if not exists last_status text;
alter table public.lead_sources add column if not exists last_failure_kind text;

alter table public.lead_sources
  add constraint lead_sources_last_status_check
  check (last_status is null or last_status in ('success','failed'));

alter table public.lead_sources
  add constraint lead_sources_last_failure_kind_check
  check (
    last_failure_kind is null
    or (last_status = 'failed'
        and last_failure_kind in ('credential','access','rate_limit','configuration','unavailable','refused','other'))
  );

comment on column public.lead_sources.last_status is
  'How this source''s own last pull went (243): success | failed. Set from the source''s own entry in a run''s source_results, never from the run as a whole.';
comment on column public.lead_sources.last_failure_kind is
  'Why the last pull failed, as a kind the console turns into an action (243). Only while last_status = failed.';

-- Backfill from what 218 left: an error on record is a failure of
-- unknown kind; a success on record is a success.
update public.lead_sources s
   set last_status = case
                       when s.last_error is not null then 'failed'
                       when s.last_success_at is not null then 'success'
                       else null
                     end,
       last_failure_kind = case when s.last_error is not null then 'other' else null end
 where s.last_status is null;

-- ── 4. Finishing a run, per source. ─────────────────────────────────────
drop function if exists public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb,text);

create or replace function public.leadops_finish_run(
  p_run_id   uuid,
  p_status   text,
  p_inserted int,
  p_skipped  int,
  p_merged   int,
  p_error    text,
  p_cursors  jsonb,
  p_actor_label text default null,
  p_source_results jsonb default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_run     public.lead_ingestion_runs%rowtype;
  v_key     text;
  v_label   text := nullif(btrim(coalesce(p_actor_label, '')), '');
  v_results jsonb := '[]'::jsonb;
  v_entry   jsonb;
  v_sid     uuid;
  v_st      text;
  v_kind    text;
  v_note    text;
  v_found   int;
  v_ins     int;
  v_known   int;
  v_ref     int;
begin
  perform public.leadops_require_growth();

  -- `queued` is deliberately NOT accepted here (218): finishing a run back
  -- into the queue would let a worker loop on it.
  if p_status is null or p_status not in ('running','success','partial','failed') then
    raise exception 'VALIDATION_FAILED: a run is running, success, partial or failed';
  end if;
  if p_source_results is not null and jsonb_typeof(p_source_results) <> 'array' then
    raise exception 'VALIDATION_FAILED: source results are a list';
  end if;
  -- A partial run that cannot say which source failed is not partial, it
  -- is unexplained.
  if p_status = 'partial'
     and (p_source_results is null or jsonb_array_length(p_source_results) = 0) then
    raise exception 'VALIDATION_FAILED: a partial run must say how each source did';
  end if;

  select * into v_run from public.lead_ingestion_runs r where r.id = p_run_id;
  if not found then
    raise exception 'NOT_FOUND: no such run';
  end if;

  -- A cleaned copy: known keys only, bounded text, counts that cannot go
  -- negative, and only sources this run actually asked for.
  if p_source_results is not null then
    for v_entry in select e from jsonb_array_elements(p_source_results) e
    loop
      if jsonb_typeof(v_entry) <> 'object' then
        raise exception 'VALIDATION_FAILED: a source result is an object';
      end if;
      begin
        v_sid := (v_entry ->> 'sourceId')::uuid;
      exception when others then
        v_sid := null;
      end;
      if v_sid is null or not (v_sid = any (v_run.source_ids)) then
        raise exception 'VALIDATION_FAILED: a source result names a source this run did not ask for';
      end if;
      v_st := v_entry ->> 'status';
      if v_st is null or v_st not in ('success','failed','skipped') then
        raise exception 'VALIDATION_FAILED: a source result is success, failed or skipped';
      end if;
      v_found := greatest(0, coalesce((v_entry ->> 'found')::int, 0));
      v_ins   := greatest(0, coalesce((v_entry ->> 'inserted')::int, 0));
      v_known := greatest(0, coalesce((v_entry ->> 'known')::int, 0));
      v_ref   := greatest(0, coalesce((v_entry ->> 'refused')::int, 0));
      v_kind  := case when v_st = 'failed' then coalesce(nullif(v_entry ->> 'kind', ''), 'other') end;
      if v_kind is not null
         and v_kind not in ('credential','access','rate_limit','configuration','unavailable','refused','other') then
        v_kind := 'other';
      end if;
      v_note := left(nullif(btrim(coalesce(v_entry ->> 'error', '')), ''), 500);

      v_results := v_results || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'sourceId', v_sid,
        'label',    left(coalesce(v_entry ->> 'label', ''), 200),
        'status',   v_st,
        'found',    v_found,
        'inserted', v_ins,
        'known',    v_known,
        'refused',  v_ref,
        'error',    v_note,
        'kind',     v_kind,
        'action',   left(nullif(btrim(coalesce(v_entry ->> 'action', '')), ''), 300))));
    end loop;
  end if;

  update public.lead_ingestion_runs r
     set status         = p_status,
         inserted_count = greatest(0, coalesce(p_inserted, 0)),
         skipped_count  = greatest(0, coalesce(p_skipped, 0)),
         merged_count   = greatest(0, coalesce(p_merged, 0)),
         error          = nullif(btrim(coalesce(p_error, '')), ''),
         source_results = v_results,
         finished_at    = case when p_status = 'running' then null else now() end
   where r.id = p_run_id;

  if p_source_results is null then
    -- 218's rule, for callers that do not report per source.
    update public.lead_sources s
       set last_run_at       = now(),
           last_success_at   = case when p_status = 'success' then now() else s.last_success_at end,
           last_error        = case when p_status = 'failed'
                                    then nullif(btrim(coalesce(p_error, '')), '')
                                    else null end,
           last_status       = case when p_status in ('success','failed') then p_status else s.last_status end,
           last_failure_kind = case when p_status = 'failed' then 'other' else null end
     where s.id = any (v_run.source_ids);
  else
    -- Each source from its OWN entry. A success clears that source's
    -- error; a failure names that source's error and kind; a skip (an
    -- inbound-only source, or one switched off after queueing) leaves its
    -- health as it was.
    update public.lead_sources s
       set last_run_at       = now(),
           last_success_at   = case when e.st = 'success' then now() else s.last_success_at end,
           last_status       = case when e.st in ('success','failed') then e.st else s.last_status end,
           last_error        = case when e.st = 'failed' then coalesce(e.note, 'failed')
                                    when e.st = 'success' then null
                                    else s.last_error end,
           last_failure_kind = case when e.st = 'failed' then e.kind
                                    when e.st = 'success' then null
                                    else s.last_failure_kind end
      from (select (x ->> 'sourceId')::uuid as sid,
                   x ->> 'status' as st,
                   x ->> 'error'  as note,
                   x ->> 'kind'   as kind
              from jsonb_array_elements(v_results) x) e
     where s.id = e.sid;

    update public.lead_sources s
       set last_run_at = now()
     where s.id = any (v_run.source_ids)
       and not exists (select 1 from jsonb_array_elements(v_results) x
                        where (x ->> 'sourceId')::uuid = s.id);
  end if;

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
                        'sourcesFailed', (select count(*) from jsonb_array_elements(v_results) x where x ->> 'status' = 'failed'),
                        'sourcesReported', jsonb_array_length(v_results),
                        'requestedByLabel', v_run.requested_by_label));

  return jsonb_build_object('runId', p_run_id, 'status', p_status);
end;
$$;

revoke all on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb,text,jsonb) from public, anon, authenticated;
grant execute on function public.leadops_finish_run(uuid,text,integer,integer,integer,text,jsonb,text,jsonb) to service_role;

-- ── 5. The source board shows each source's health. ────────────────────
-- Same signature as 215, so 217's grants (service_role only) are kept.
create or replace function public.leadops_source_board()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.leadops_require_growth();

  return jsonb_build_object(
    'sources', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'platform', s.platform,
               'connector', s.connector,
               'authMode', s.auth_mode,
               'label', s.label,
               'personaHint', s.persona_hint,
               'enabled', s.enabled,
               'authorisationNote', s.authorisation_note,
               'retentionDays', s.retention_days,
               -- `secret_ref` stays out: a console has no use for even the name.
               'config', s.config,
               'cursorToken', s.cursor_token,
               'lastRunAt', s.last_run_at,
               'lastSuccessAt', s.last_success_at,
               'lastError', s.last_error,
               'lastStatus', s.last_status,
               'lastFailureKind', s.last_failure_kind,
               'signalCount', (select count(*) from public.lead_activities a where a.source_id = s.id))
             order by s.platform, s.label)
      from public.lead_sources s), '[]'::jsonb),
    'runs', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.started_at desc)
        from (select * from public.lead_ingestion_runs r2
               order by r2.started_at desc limit 20) r), '[]'::jsonb));
end;
$$;

-- ── 6. Proof, in the chain, rolled back. ────────────────────────────────
do $proof$
declare
  v_runs_before    int;
  v_sources_before int;
  v_n       int;
  v_result  jsonb;
  v_ok      uuid;
  v_bad     uuid;
  v_run     uuid;
  v_run2    uuid;
  v_raised  text;
begin
  select count(*) into v_runs_before from public.lead_ingestion_runs;
  select count(*) into v_sources_before from public.lead_sources;

  begin
    v_result := public.leadops_upsert_source(
      null::uuid, 'youtube', 'youtube_comments', 'public_api',
      'Probe source 243 good', 'learner',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, true, 'probe', 'probe-operator');
    v_ok := (v_result ->> 'sourceId')::uuid;
    v_result := public.leadops_upsert_source(
      null::uuid, 'reddit', 'reddit_search', 'oauth',
      'Probe source 243 bad', 'learner',
      'Migration probe only. Rolled back before this migration commits.',
      '{}'::jsonb, null::text, 30, true, 'probe', 'probe-operator');
    v_bad := (v_result ->> 'sourceId')::uuid;

    v_result := public.leadops_enqueue_run(array[v_ok, v_bad], 'learner', 'probe', 'probe-operator');
    v_run := (v_result ->> 'runId')::uuid;

    -- A partial run without per-source results is refused.
    v_raised := null;
    begin
      perform public.leadops_finish_run(v_run, 'partial', 1, 0, 0, 'x', '{}'::jsonb, 'probe-worker');
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'VALIDATION_FAILED%' then
      raise exception '243: a partial run was accepted without saying which source failed';
    end if;

    -- A result naming a source the run did not ask for is refused.
    v_raised := null;
    begin
      perform public.leadops_finish_run(v_run, 'partial', 1, 0, 0, 'x', '{}'::jsonb, 'probe-worker',
        jsonb_build_array(jsonb_build_object('sourceId', '00000000-0000-4000-8000-000000000000', 'status', 'failed')));
    exception when others then
      v_raised := sqlerrm;
    end;
    if v_raised is null or v_raised not like 'VALIDATION_FAILED%' then
      raise exception '243: a source result for a foreign source was accepted';
    end if;

    -- The real thing: one source worked, one failed on its credential.
    perform public.leadops_finish_run(v_run, 'partial', 2, 1, 0,
      'Probe source 243 bad: REDDIT_BEARER_TOKEN is not configured', '{}'::jsonb, 'probe-worker',
      jsonb_build_array(
        jsonb_build_object('sourceId', v_ok, 'label', 'Probe source 243 good', 'status', 'success',
                           'found', 3, 'inserted', 2, 'known', 1, 'refused', 0),
        jsonb_build_object('sourceId', v_bad, 'label', 'Probe source 243 bad', 'status', 'failed',
                           'found', 0, 'error', 'REDDIT_BEARER_TOKEN is not configured',
                           'kind', 'credential', 'action', 'Add the token in the server environment, then run again.',
                           'secret', 'must-not-survive')));

    if (select r.status from public.lead_ingestion_runs r where r.id = v_run) <> 'partial' then
      raise exception '243: the run was not stored as partial';
    end if;
    if (select jsonb_array_length(r.source_results) from public.lead_ingestion_runs r where r.id = v_run) <> 2 then
      raise exception '243: the run does not carry one result per source';
    end if;
    if exists (select 1 from public.lead_ingestion_runs r, jsonb_array_elements(r.source_results) x
                where r.id = v_run and x ? 'secret') then
      raise exception '243: an unknown key survived into source_results';
    end if;
    if (select s.last_status from public.lead_sources s where s.id = v_ok) <> 'success'
       or (select s.last_error from public.lead_sources s where s.id = v_ok) is not null then
      raise exception '243: the working source did not keep a clean success';
    end if;
    if (select s.last_status from public.lead_sources s where s.id = v_bad) <> 'failed'
       or (select s.last_failure_kind from public.lead_sources s where s.id = v_bad) <> 'credential'
       or (select s.last_error from public.lead_sources s where s.id = v_bad) not like 'REDDIT_BEARER_TOKEN%' then
      raise exception '243: the failing source was not marked failed with its own kind and error';
    end if;

    -- The next run where it works clears its health.
    v_result := public.leadops_enqueue_run(array[v_bad], 'learner', 'probe', 'probe-operator');
    v_run2 := (v_result ->> 'runId')::uuid;
    perform public.leadops_finish_run(v_run2, 'success', 1, 0, 0, null, '{}'::jsonb, 'probe-worker',
      jsonb_build_array(jsonb_build_object('sourceId', v_bad, 'status', 'success', 'found', 1, 'inserted', 1)));
    if (select s.last_status from public.lead_sources s where s.id = v_bad) <> 'success'
       or (select s.last_error from public.lead_sources s where s.id = v_bad) is not null
       or (select s.last_failure_kind from public.lead_sources s where s.id = v_bad) is not null then
      raise exception '243: a later success did not clear the source''s failure';
    end if;

    -- The 218 call shape still works.
    v_result := public.leadops_enqueue_run(array[v_ok], 'learner', 'probe', 'probe-operator');
    perform public.leadops_finish_run((v_result ->> 'runId')::uuid, 'success', 0, 0, 0, null, '{}'::jsonb, 'probe-worker');

    -- The board carries the health fields.
    v_result := public.leadops_source_board();
    if not exists (select 1 from jsonb_array_elements(v_result -> 'sources') x
                    where x ->> 'id' = v_bad::text and x ? 'lastStatus' and x ? 'lastFailureKind') then
      raise exception '243: the source board does not show a source''s health';
    end if;

    raise exception 'probe complete, rolling back';
  exception when others then
    if sqlerrm <> 'probe complete, rolling back' then
      raise exception '243: per-source run probe failed: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  select count(*) into v_n from public.lead_ingestion_runs;
  if v_n <> v_runs_before then
    raise exception '243: the probe left % run(s) behind', v_n - v_runs_before;
  end if;
  select count(*) into v_n from public.lead_sources;
  if v_n <> v_sources_before then
    raise exception '243: the probe left % source(s) behind', v_n - v_sources_before;
  end if;
end $proof$;
