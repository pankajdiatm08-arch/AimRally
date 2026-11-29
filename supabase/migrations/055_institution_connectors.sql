-- ═══════════════════════════════════════════════════════════════════════
-- 055 — INSTITUTION / LMS CONNECTORS
--
-- A standards-ready boundary without pretending a generic webhook is full
-- LTI 1.3. Today an institution can use a signed webhook or a private CSV
-- export. Events are durable, asynchronous and retryable, so an LMS outage
-- never blocks checkout, attendance, certificates or a live class.
--
-- Secrets are NOT stored. `secret_key_ref=COLLEGE_A` resolves only on the
-- server from `LMS_INTEGRATION_SECRET_COLLEGE_A`.
-- ═══════════════════════════════════════════════════════════════════════

create table public.institution_integrations (
  id               uuid primary key default gen_random_uuid(),
  institution_id   uuid not null references public.institutions(id) on delete cascade,
  kind             text not null check (kind in ('signed_webhook','csv_export')),
  display_name     text not null check (length(trim(display_name)) between 2 and 120),
  endpoint_url     text,
  secret_key_ref   text,
  event_types      text[] not null default array[
                     'cohort.member_activated','cohort.session_attached',
                     'attendance.recorded','certificate.issued','recording.published'
                   ]::text[],
  enabled          boolean not null default false,
  created_by       uuid not null references public.profiles(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (institution_id, display_name),
  check (
    (kind = 'csv_export' and endpoint_url is null and secret_key_ref is null)
    or
    (kind = 'signed_webhook'
      and endpoint_url ~ '^https://[^[:space:]]+$'
      and secret_key_ref ~ '^[A-Z][A-Z0-9_]{2,39}$')
  )
);

create table public.integration_outbox (
  id               uuid primary key default gen_random_uuid(),
  integration_id   uuid not null references public.institution_integrations(id) on delete cascade,
  event_type       text not null check (event_type ~ '^[a-z][a-z0-9_.]{2,79}$'),
  entity_type      text not null check (entity_type ~ '^[a-z][a-z0-9_]{0,39}$'),
  entity_id        text not null check (length(entity_id) between 1 and 160),
  dedupe_key       text not null,
  payload          jsonb not null check (jsonb_typeof(payload) = 'object')
                   check (octet_length(payload::text) <= 16384),
  status           text not null default 'pending'
                   check (status in ('pending','processing','delivered','failed','dead')),
  attempts         int not null default 0 check (attempts between 0 and 20),
  available_at     timestamptz not null default now(),
  locked_at        timestamptz,
  lock_token       uuid,
  delivered_at     timestamptz,
  last_error       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (integration_id, dedupe_key)
);

create index idx_integration_outbox_dispatch
  on public.integration_outbox(status, available_at)
  where status in ('pending','failed','processing');
create index idx_integration_outbox_integration
  on public.integration_outbox(integration_id, created_at desc);

alter table public.institution_integrations enable row level security;
alter table public.integration_outbox enable row level security;

create policy institution_integrations_admin_read on public.institution_integrations
  for select using (public.is_institution_admin(institution_id));
create policy integration_outbox_admin_read on public.integration_outbox
  for select using (
    exists (
      select 1 from public.institution_integrations ii
       where ii.id = integration_id
         and public.is_institution_admin(ii.institution_id)
    )
  );

create or replace function public.upsert_institution_integration(
  p_institution_id uuid,
  p_integration_id uuid,
  p_kind text,
  p_display_name text,
  p_endpoint_url text default null,
  p_secret_key_ref text default null,
  p_event_types text[] default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_events text[];
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_institution_admin(p_institution_id) then raise exception 'FORBIDDEN'; end if;
  if p_kind not in ('signed_webhook','csv_export') then raise exception 'VALIDATION_FAILED'; end if;
  if length(trim(coalesce(p_display_name,''))) not between 2 and 120 then raise exception 'VALIDATION_FAILED'; end if;

  v_events := coalesce(p_event_types, array[
    'cohort.member_activated','cohort.session_attached','attendance.recorded',
    'certificate.issued','recording.published'
  ]::text[]);
  if cardinality(v_events) < 1 or cardinality(v_events) > 20 then raise exception 'VALIDATION_FAILED'; end if;

  if p_kind = 'signed_webhook' then
    if coalesce(p_endpoint_url,'') !~ '^https://[^[:space:]]+$'
       or coalesce(p_secret_key_ref,'') !~ '^[A-Z][A-Z0-9_]{2,39}$' then
      raise exception 'VALIDATION_FAILED';
    end if;
  else
    p_endpoint_url := null;
    p_secret_key_ref := null;
  end if;

  if p_integration_id is null then
    insert into public.institution_integrations (
      institution_id, kind, display_name, endpoint_url, secret_key_ref,
      event_types, enabled, created_by
    ) values (
      p_institution_id, p_kind, trim(p_display_name), p_endpoint_url,
      p_secret_key_ref, v_events, false, v_uid
    ) returning id into v_id;
  else
    update public.institution_integrations
       set kind = p_kind,
           display_name = trim(p_display_name),
           endpoint_url = p_endpoint_url,
           secret_key_ref = p_secret_key_ref,
           event_types = v_events,
           enabled = false,
           updated_at = now()
     where id = p_integration_id and institution_id = p_institution_id
     returning id into v_id;
    if v_id is null then raise exception 'NOT_FOUND'; end if;
  end if;

  return json_build_object('integration_id', v_id, 'enabled', false);
end;
$$;

create or replace function public.set_institution_integration_enabled(
  p_integration_id uuid,
  p_enabled boolean
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_row public.institution_integrations%rowtype;
begin
  select * into v_row from public.institution_integrations where id = p_integration_id;
  if v_row.id is null then raise exception 'NOT_FOUND'; end if;
  if not public.is_institution_admin(v_row.institution_id) then raise exception 'FORBIDDEN'; end if;
  update public.institution_integrations
     set enabled = coalesce(p_enabled,false), updated_at = now()
   where id = p_integration_id;
  return json_build_object('integration_id', p_integration_id, 'enabled', coalesce(p_enabled,false));
end;
$$;

create or replace function public.institution_integrations_for_current_user(p_institution_id uuid)
returns table (
  integration_id uuid, kind text, display_name text, endpoint_url text,
  secret_key_ref text, event_types text[], enabled boolean,
  created_at timestamptz, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select ii.id, ii.kind, ii.display_name, ii.endpoint_url, ii.secret_key_ref,
         ii.event_types, ii.enabled, ii.created_at, ii.updated_at
    from public.institution_integrations ii
   where ii.institution_id = p_institution_id
     and public.is_institution_admin(p_institution_id)
   order by ii.created_at;
$$;

create or replace function public.institution_outbox_for_current_user(
  p_institution_id uuid, p_limit int default 100
) returns table (
  event_id uuid, integration_id uuid, integration_name text, event_type text,
  entity_type text, entity_id text, status text, attempts int,
  available_at timestamptz, delivered_at timestamptz, last_error text, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select o.id, o.integration_id, ii.display_name, o.event_type,
         o.entity_type, o.entity_id, o.status, o.attempts,
         o.available_at, o.delivered_at, o.last_error, o.created_at
    from public.integration_outbox o
    join public.institution_integrations ii on ii.id = o.integration_id
   where ii.institution_id = p_institution_id
     and public.is_institution_admin(p_institution_id)
   order by o.created_at desc
   limit greatest(1, least(coalesce(p_limit,100),500));
$$;

create or replace function public.queue_institution_event(
  p_institution_id uuid,
  p_event_type text,
  p_entity_type text,
  p_entity_id text,
  p_dedupe_key text,
  p_payload jsonb
) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_count int := 0;
  v_row record;
begin
  if p_event_type !~ '^[a-z][a-z0-9_.]{2,79}$'
     or p_entity_type !~ '^[a-z][a-z0-9_]{0,39}$'
     or coalesce(p_entity_id,'') = ''
     or coalesce(p_dedupe_key,'') = ''
     or jsonb_typeof(coalesce(p_payload,'{}'::jsonb)) <> 'object' then
    raise exception 'VALIDATION_FAILED';
  end if;

  for v_row in
    select id from public.institution_integrations
     where institution_id = p_institution_id
       and kind = 'signed_webhook'
       and enabled = true
       and p_event_type = any(event_types)
  loop
    insert into public.integration_outbox (
      integration_id, event_type, entity_type, entity_id, dedupe_key, payload
    ) values (
      v_row.id, p_event_type, p_entity_type, p_entity_id, p_dedupe_key, p_payload
    ) on conflict (integration_id, dedupe_key) do nothing;
    if found then v_count := v_count + 1; end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.queue_integration_test_event(p_integration_id uuid)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_row public.institution_integrations%rowtype;
  v_key text;
begin
  select * into v_row from public.institution_integrations where id = p_integration_id;
  if v_row.id is null then raise exception 'NOT_FOUND'; end if;
  if not public.is_institution_admin(v_row.institution_id) then raise exception 'FORBIDDEN'; end if;
  if v_row.kind <> 'signed_webhook' then raise exception 'CONFLICT'; end if;
  v_key := 'test:' || gen_random_uuid()::text;
  insert into public.integration_outbox (
    integration_id, event_type, entity_type, entity_id, dedupe_key, payload
  ) values (
    v_row.id, 'integration.test', 'institution', v_row.institution_id::text,
    v_key, jsonb_build_object(
      'institutionId', v_row.institution_id,
      'integrationId', v_row.id,
      'message', 'MentorPool connector test',
      'occurredAt', now()
    )
  );
  return json_build_object('queued', true);
end;
$$;

create or replace function public.claim_integration_events(p_limit int default 25)
returns table (
  event_id uuid, lock_token uuid, integration_id uuid, event_type text,
  entity_type text, entity_id text, payload jsonb, attempts int,
  endpoint_url text, secret_key_ref text
)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with candidates as (
    select o.id
      from public.integration_outbox o
      join public.institution_integrations ii on ii.id = o.integration_id
     where ii.enabled = true and ii.kind = 'signed_webhook'
       and (
         (o.status in ('pending','failed') and o.available_at <= now())
         or (o.status = 'processing' and o.locked_at < now() - interval '10 minutes')
       )
     order by o.available_at, o.created_at
     for update skip locked
     limit greatest(1, least(coalesce(p_limit,25),100))
  ), claimed as (
    update public.integration_outbox o
       set status = 'processing', attempts = attempts + 1,
           locked_at = now(), lock_token = gen_random_uuid(), updated_at = now()
      from candidates c
     where o.id = c.id
     returning o.*
  )
  select c.id, c.lock_token, c.integration_id, c.event_type,
         c.entity_type, c.entity_id, c.payload, c.attempts,
         ii.endpoint_url, ii.secret_key_ref
    from claimed c
    join public.institution_integrations ii on ii.id = c.integration_id;
end;
$$;

create or replace function public.finish_integration_event(
  p_event_id uuid,
  p_lock_token uuid,
  p_success boolean,
  p_error text default null,
  p_retry_seconds int default 60
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_attempts int;
begin
  select attempts into v_attempts from public.integration_outbox
   where id = p_event_id and lock_token = p_lock_token and status = 'processing'
   for update;
  if v_attempts is null then raise exception 'CONFLICT'; end if;

  if coalesce(p_success,false) then
    update public.integration_outbox
       set status = 'delivered', delivered_at = now(), last_error = null,
           locked_at = null, lock_token = null, updated_at = now()
     where id = p_event_id;
  else
    update public.integration_outbox
       set status = case when v_attempts >= 10 then 'dead' else 'failed' end,
           available_at = case when v_attempts >= 10 then available_at
                               else now() + make_interval(secs => greatest(30, least(coalesce(p_retry_seconds,60),21600))) end,
           last_error = left(coalesce(p_error,'delivery failed'),1000),
           locked_at = null, lock_token = null, updated_at = now()
     where id = p_event_id;
  end if;
end;
$$;

-- Automatic, privacy-bounded events. No names, emails, message text,
-- storage paths or payment details leave the core database.
create or replace function public.enqueue_cohort_integration_event()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_institution uuid;
  v_cohort uuid;
begin
  if tg_table_name = 'cohort_members' then
    if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
      select institution_id into v_institution from public.cohorts where id = new.cohort_id;
      perform public.queue_institution_event(
        v_institution, 'cohort.member_activated', 'cohort_member',
        new.cohort_id::text || ':' || new.user_id::text,
        'member:' || new.cohort_id::text || ':' || new.user_id::text || ':active',
        jsonb_build_object('cohortId',new.cohort_id,'userId',new.user_id,'role',new.member_role,'status','active','occurredAt',now())
      );
    end if;
  elsif tg_table_name = 'cohort_sessions' then
    select institution_id into v_institution from public.cohorts where id = new.cohort_id;
    perform public.queue_institution_event(
      v_institution, 'cohort.session_attached', 'cohort_session',
      new.cohort_id::text || ':' || new.session_id::text,
      'session:' || new.cohort_id::text || ':' || new.session_id::text,
      jsonb_build_object('cohortId',new.cohort_id,'sessionId',new.session_id,'occurredAt',now())
    );
  elsif tg_table_name = 'session_participants' then
    if new.attended = true and (tg_op = 'INSERT' or old.attended is distinct from true) then
      for v_cohort, v_institution in
        select cs.cohort_id, c.institution_id
          from public.cohort_sessions cs join public.cohorts c on c.id = cs.cohort_id
         where cs.session_id = new.session_id
      loop
        perform public.queue_institution_event(
          v_institution, 'attendance.recorded', 'attendance',
          new.session_id::text || ':' || new.user_id::text,
          'attendance:' || new.session_id::text || ':' || new.user_id::text,
          jsonb_build_object('cohortId',v_cohort,'sessionId',new.session_id,'userId',new.user_id,'attended',true,'occurredAt',now())
        );
      end loop;
    end if;
  elsif tg_table_name = 'certificates' then
    for v_cohort, v_institution in
      select cs.cohort_id, c.institution_id
        from public.cohort_sessions cs join public.cohorts c on c.id = cs.cohort_id
       where cs.session_id = new.session_id
    loop
      perform public.queue_institution_event(
        v_institution, 'certificate.issued', 'certificate', new.id::text,
        'certificate:' || new.id::text,
        jsonb_build_object('cohortId',v_cohort,'sessionId',new.session_id,'userId',new.learner_id,'certificateId',new.id,'code',new.code,'occurredAt',new.issued_at)
      );
    end loop;
  elsif tg_table_name = 'session_recordings' then
    if new.visible = true and (tg_op = 'INSERT' or old.visible is distinct from true or old.available_until is distinct from new.available_until) then
      for v_cohort, v_institution in
        select cs.cohort_id, c.institution_id
          from public.cohort_sessions cs join public.cohorts c on c.id = cs.cohort_id
         where cs.session_id = new.session_id
      loop
        perform public.queue_institution_event(
          v_institution, 'recording.published', 'recording', new.id::text,
          'recording:' || new.id::text || ':' || new.available_until::text,
          jsonb_build_object('cohortId',v_cohort,'sessionId',new.session_id,'recordingId',new.id,'availableUntil',new.available_until,'occurredAt',now())
        );
      end loop;
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_connector_cohort_member after insert or update of status on public.cohort_members
  for each row execute function public.enqueue_cohort_integration_event();
create trigger trg_connector_cohort_session after insert on public.cohort_sessions
  for each row execute function public.enqueue_cohort_integration_event();
create trigger trg_connector_attendance after insert or update of attended on public.session_participants
  for each row execute function public.enqueue_cohort_integration_event();
create trigger trg_connector_certificate after insert on public.certificates
  for each row execute function public.enqueue_cohort_integration_event();
create trigger trg_connector_recording after insert or update of visible, available_until on public.session_recordings
  for each row execute function public.enqueue_cohort_integration_event();

revoke all on function public.upsert_institution_integration(uuid,uuid,text,text,text,text,text[]) from public;
grant execute on function public.upsert_institution_integration(uuid,uuid,text,text,text,text,text[]) to authenticated;
revoke all on function public.set_institution_integration_enabled(uuid,boolean) from public;
grant execute on function public.set_institution_integration_enabled(uuid,boolean) to authenticated;
revoke all on function public.institution_integrations_for_current_user(uuid) from public;
grant execute on function public.institution_integrations_for_current_user(uuid) to authenticated;
revoke all on function public.institution_outbox_for_current_user(uuid,int) from public;
grant execute on function public.institution_outbox_for_current_user(uuid,int) to authenticated;
revoke all on function public.queue_integration_test_event(uuid) from public;
grant execute on function public.queue_integration_test_event(uuid) to authenticated;
revoke all on function public.claim_integration_events(int) from public;
grant execute on function public.claim_integration_events(int) to service_role;
revoke all on function public.finish_integration_event(uuid,uuid,boolean,text,int) from public;
grant execute on function public.finish_integration_event(uuid,uuid,boolean,text,int) to service_role;

insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values (
  'enableLmsConnectors', false,
  'Institution-controlled signed webhooks and private CSV exports with a durable retry outbox. This is an integration boundary, not a claim of LTI 1.3 certification.',
  'Institution and LMS connectors', 'operations', 'high', 'beta',
  false, false, false, true, true
) on conflict (key) do update set
  description = excluded.description, label = excluded.label,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;
