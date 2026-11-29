-- 307 — EXPLICIT APPROVAL BEFORE EXPIRED RECORDING BYTES ARE DELETED
--
-- Expiry has always ended learner access. Physical object deletion is a
-- separate, irreversible operations decision, so the scheduler fails closed
-- until an administrator enables this dedicated platform-wide switch. Older
-- recordings without a retention snapshot predate the policy and are never
-- picked up by the new queue.

insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableRecordingStorageRetentionCleanup',
  false,
  'Delete expired recording storage',
  'Permanently delete storage for published recordings after their admin-set retention period. Off preserves expired objects while access remains blocked.',
  'operations', 'high', 'beta',
  'none', false, false, false,
  true, true, 'enableRecordings'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

do $$
declare f public.feature_flags%rowtype;
begin
  select * into f from public.feature_flags where key = 'enableRecordingStorageRetentionCleanup';
  if not found then raise exception '307: retention cleanup flag was not created'; end if;
  if f.enabled is not false or f.rollout <> 'none' then
    raise exception '307: retention cleanup must ship off (enabled %, rollout %)', f.enabled, f.rollout;
  end if;
  if f.parent_key is distinct from 'enableRecordings'
     or f.category <> 'operations' or f.risk_level <> 'high'
     or f.is_guardrail is not true or f.is_connected is not true then
    raise exception '307: retention cleanup flag metadata is not as declared';
  end if;
end;
$$;

-- Background work has no viewer. Resolve the switch from its global rollout
-- and every ancestor, rather than an audience or individual override.
create or replace function public.platform_flag_chain_on(p_key text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_key text := nullif(btrim(coalesce(p_key, '')), '');
  v_parent text;
  v_enabled boolean;
  v_rollout text;
  v_seen text[] := array[]::text[];
  v_depth integer := 0;
begin
  while v_key is not null loop
    v_depth := v_depth + 1;
    if v_depth > 10 or v_key = any(v_seen) then return false; end if;
    v_seen := array_append(v_seen, v_key);

    select enabled, rollout, parent_key
      into v_enabled, v_rollout, v_parent
      from public.feature_flags
     where key = v_key;
    if not found or v_enabled is not true or v_rollout <> 'all' then return false; end if;
    v_key := nullif(btrim(coalesce(v_parent, '')), '');
  end loop;
  return true;
exception when others then
  return false;
end;
$$;

revoke all on function public.platform_flag_chain_on(text) from public, anon, authenticated;
grant execute on function public.platform_flag_chain_on(text) to service_role;

create or replace function public.queue_expired_recording_storage_cleanup(
  p_limit integer default 100
) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare
  v_queued integer;
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  if not public.platform_flag_chain_on('enableRecordingStorageRetentionCleanup') then
    return 0;
  end if;

  with expired as (
    select r.id, r.storage_path, r.captions_path, r.available_until
      from public.session_recordings r
     where r.retention_days_snapshot is not null
       and r.available_until <= now()
       and r.storage_deleted_at is null
       and r.storage_cleanup_queued_at is null
     order by r.available_until asc
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 100), 500))
  ), artifacts as (
    select e.id as recording_id, e.storage_path, 'video'::text as artifact_kind,
           e.available_until as available_until_snapshot
      from expired e
    union all
    select e.id, c.storage_path, 'captions'::text, e.available_until
      from expired e
      join public.recording_caption_tracks c on c.recording_id = e.id
    union all
    select e.id, e.captions_path, 'captions'::text, e.available_until
      from expired e
     where e.captions_path is not null
       and not exists (
         select 1 from public.recording_caption_tracks c
          where c.recording_id = e.id and c.storage_path = e.captions_path
       )
  ), inserted as (
    insert into public.recording_storage_cleanup_jobs (
      recording_id, storage_path, artifact_kind, available_until_snapshot
    )
    select recording_id, storage_path, artifact_kind, available_until_snapshot
      from artifacts
    on conflict (recording_id, storage_path, available_until_snapshot) do nothing
    returning recording_id
  ), marked as (
    update public.session_recordings r
       set storage_cleanup_queued_at = now()
      from expired e
     where r.id = e.id
    returning r.id
  )
  select count(*) into v_queued from marked;

  return coalesce(v_queued, 0);
end;
$$;

create or replace function public.claim_recording_storage_cleanup(
  p_limit integer default 25
) returns table (
  job_id uuid,
  lock_token uuid,
  storage_path text,
  artifact_kind text,
  attempts integer
)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  if not public.platform_flag_chain_on('enableRecordingStorageRetentionCleanup') then
    return;
  end if;

  update public.recording_storage_cleanup_jobs j
     set status = 'cancelled', lock_token = null, locked_at = null, updated_at = now()
   where (
       j.status = 'queued'
       or (j.status = 'processing' and j.locked_at < now() - interval '20 minutes')
     )
     and not exists (
       select 1
         from public.session_recordings r
        where r.id = j.recording_id
          and r.available_until = j.available_until_snapshot
          and r.storage_deleted_at is null
          and r.available_until <= now()
          and (
            (j.artifact_kind = 'video' and r.storage_path = j.storage_path)
            or (j.artifact_kind = 'captions' and exists (
              select 1 from public.recording_caption_tracks c
               where c.recording_id = r.id and c.storage_path = j.storage_path
            ))
            or (j.artifact_kind = 'captions' and r.captions_path = j.storage_path)
          )
     );

  return query
  with candidates as (
    select j.id
      from public.recording_storage_cleanup_jobs j
      join public.session_recordings r on r.id = j.recording_id
     where r.available_until = j.available_until_snapshot
       and r.storage_deleted_at is null
       and r.available_until <= now()
       and (
         (j.status = 'queued' and j.available_at <= now())
         or (j.status = 'processing' and j.locked_at < now() - interval '20 minutes')
       )
       and (
         (j.artifact_kind = 'video' and r.storage_path = j.storage_path)
         or (j.artifact_kind = 'captions' and exists (
           select 1 from public.recording_caption_tracks c
            where c.recording_id = r.id and c.storage_path = j.storage_path
         ))
         or (j.artifact_kind = 'captions' and r.captions_path = j.storage_path)
       )
     order by j.available_at asc, j.created_at asc
     for update skip locked
     limit greatest(1, least(coalesce(p_limit, 25), 100))
  ), claimed as (
    update public.recording_storage_cleanup_jobs j
       set status = 'processing', attempts = j.attempts + 1,
           locked_at = now(), lock_token = gen_random_uuid(), updated_at = now()
      from candidates c
     where j.id = c.id
    returning j.*
  )
  select c.id, c.lock_token, c.storage_path, c.artifact_kind, c.attempts
    from claimed c;
end;
$$;

revoke all on function public.queue_expired_recording_storage_cleanup(integer) from public, anon, authenticated;
grant execute on function public.queue_expired_recording_storage_cleanup(integer) to service_role;
revoke all on function public.claim_recording_storage_cleanup(integer) from public, anon, authenticated;
grant execute on function public.claim_recording_storage_cleanup(integer) to service_role;
