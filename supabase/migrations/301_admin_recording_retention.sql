-- 301 — ADMIN-OWNED RECORDING RETENTION AND ASYNCHRONOUS STORAGE CLEANUP
--
-- A recording can be a paid, attendance-bound learning artefact. Its lifetime
-- must therefore be one platform policy, not an unchecked choice in a mentor
-- upload form. The policy is snapshotted when a recording is published (or
-- replaced); changing it later never silently shortens an existing learner's
-- access. Expired bytes are removed only by the existing scheduled sweep.

create table public.recording_retention_settings (
  id              boolean primary key default true check (id),
  retention_days  integer not null check (retention_days between 1 and 365),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);

insert into public.recording_retention_settings (id, retention_days)
values (true, 30)
on conflict (id) do nothing;

comment on table public.recording_retention_settings is
  '301. One platform-owned recording retention setting. The selected days are snapshotted only when a recording is published or replaced; changing this row never rewrites existing availability.';

alter table public.recording_retention_settings enable row level security;
revoke all on table public.recording_retention_settings from public, anon, authenticated;

alter table public.session_recordings
  add column if not exists retention_days_snapshot integer
    check (retention_days_snapshot is null or retention_days_snapshot between 1 and 365),
  add column if not exists storage_cleanup_queued_at timestamptz,
  add column if not exists storage_deleted_at timestamptz;

comment on column public.session_recordings.retention_days_snapshot is
  '301. The admin-selected retention period used at this publication. NULL means the recording predates the policy and keeps its established available_until.';
comment on column public.session_recordings.storage_cleanup_queued_at is
  '301. When expiry was handed to the scheduled storage-cleanup queue; never a user-request deletion.';
comment on column public.session_recordings.storage_deleted_at is
  '301. All current publication objects were removed. The recording, order and grant metadata remains for audit.';

create table public.recording_storage_cleanup_jobs (
  id                       uuid primary key default gen_random_uuid(),
  recording_id             uuid not null references public.session_recordings(id) on delete restrict,
  storage_path             text not null,
  artifact_kind            text not null check (artifact_kind in ('video', 'captions')),
  available_until_snapshot timestamptz not null,
  status                   text not null default 'queued'
                           check (status in ('queued', 'processing', 'deleted', 'cancelled')),
  attempts                 integer not null default 0 check (attempts >= 0),
  available_at             timestamptz not null default now(),
  locked_at                timestamptz,
  lock_token               uuid,
  deleted_at               timestamptz,
  last_error               text,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (recording_id, storage_path, available_until_snapshot),
  check ((status = 'processing') = (lock_token is not null)),
  check (last_error is null or length(last_error) <= 1000)
);

create index recording_storage_cleanup_jobs_claim
  on public.recording_storage_cleanup_jobs (status, available_at, created_at);
create index recording_storage_cleanup_jobs_recording
  on public.recording_storage_cleanup_jobs (recording_id, available_until_snapshot);

comment on table public.recording_storage_cleanup_jobs is
  '301. Service-only, retryable deletion work for an expired recording publication. A completed row proves only the private object was removed; the recording and commercial ledger rows remain.';

alter table public.recording_storage_cleanup_jobs enable row level security;
revoke all on table public.recording_storage_cleanup_jobs from public, anon, authenticated;

create or replace function public.recording_retention_settings_for_admin()
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_settings public.recording_retention_settings%rowtype;
begin
  perform public.require_scope('platform');
  select * into v_settings from public.recording_retention_settings where id = true;
  if not found then raise exception 'RETENTION_NOT_CONFIGURED'; end if;
  return json_build_object(
    'retention_days', v_settings.retention_days,
    'updated_at', v_settings.updated_at
  );
end;
$$;

create or replace function public.admin_set_recording_retention_settings(
  p_retention_days integer,
  p_reason text default null
) returns json
language plpgsql volatile security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_days integer := p_retention_days;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before integer;
  v_settings public.recording_retention_settings%rowtype;
begin
  perform public.require_scope('platform');
  if v_days is null or v_days not between 1 and 365 then
    raise exception 'VALIDATION_FAILED: recording retention must be between 1 and 365 days';
  end if;
  if v_reason is null or length(v_reason) not between 3 and 500 then
    raise exception 'REASON_REQUIRED: state why recording retention changed';
  end if;

  select retention_days into v_before
    from public.recording_retention_settings where id = true for update;
  if not found then raise exception 'RETENTION_NOT_CONFIGURED'; end if;

  update public.recording_retention_settings
     set retention_days = v_days, updated_by = v_uid, updated_at = now()
   where id = true
  returning * into v_settings;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    v_uid, 'admin', 'recording_retention.settings_updated', 'recording_retention_settings', 'true', v_reason,
    jsonb_build_object('before_days', v_before, 'after_days', v_settings.retention_days)
  );

  return json_build_object('retention_days', v_settings.retention_days, 'updated_at', v_settings.updated_at);
end;
$$;

revoke all on function public.recording_retention_settings_for_admin() from public, anon;
grant execute on function public.recording_retention_settings_for_admin() to authenticated;
revoke all on function public.admin_set_recording_retention_settings(integer, text) from public, anon;
grant execute on function public.admin_set_recording_retention_settings(integer, text) to authenticated;

-- Keep the old public signature so a deployed older browser can finish an
-- in-flight upload, but deliberately ignore p_available_days. The database,
-- not the UI or route, is the final authority over the snapshot.
create or replace function public.publish_recording_v2(
  p_session_id uuid,
  p_recording_upload_id uuid,
  p_duration_seconds int default null,
  p_available_days int default 30,
  p_caption_tracks jsonb default '[]'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_recording_id uuid;
  v_video public.session_recording_uploads%rowtype;
  v_track jsonb;
  v_upload public.session_recording_uploads%rowtype;
  v_seen_languages text[] := array[]::text[];
  v_caption_paths text[] := array[]::text[];
  v_default_count int := 0;
  v_old_paths text[] := array[]::text[];
  v_old_available_until timestamptz;
  v_language text;
  v_label text;
  v_default boolean;
  v_retention_days integer;
  v_available_until timestamptz;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then raise exception 'FORBIDDEN'; end if;
  if p_duration_seconds is not null and p_duration_seconds <= 0 then
    raise exception 'VALIDATION_FAILED';
  end if;
  if jsonb_typeof(coalesce(p_caption_tracks, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_caption_tracks, '[]'::jsonb)) > 8 then
    raise exception 'VALIDATION_FAILED';
  end if;

  select retention_days into v_retention_days
    from public.recording_retention_settings where id = true;
  if v_retention_days is null or v_retention_days not between 1 and 365 then
    raise exception 'RETENTION_NOT_CONFIGURED';
  end if;
  v_available_until := now() + make_interval(days => v_retention_days);

  select * into v_video
    from public.session_recording_uploads
   where id = p_recording_upload_id
     and session_id = p_session_id
     and uploaded_by = v_uid
     and purpose = 'recording'
     and status = 'uploaded'
   for update;
  if v_video.id is null then raise exception 'UPLOAD_NOT_READY'; end if;

  for v_track in select value from jsonb_array_elements(coalesce(p_caption_tracks, '[]'::jsonb))
  loop
    if jsonb_typeof(v_track) <> 'object' then raise exception 'VALIDATION_FAILED'; end if;
    v_language := trim(coalesce(v_track->>'languageCode',''));
    v_label := trim(coalesce(v_track->>'label',''));
    v_default := coalesce((v_track->>'isDefault')::boolean, false);

    if v_language !~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
       or length(v_label) not between 2 and 80
       or v_track->>'uploadId' is null then
      raise exception 'VALIDATION_FAILED';
    end if;
    if lower(v_language) = any(v_seen_languages) then raise exception 'CONFLICT'; end if;

    select * into v_upload
      from public.session_recording_uploads
     where id = (v_track->>'uploadId')::uuid
       and session_id = p_session_id
       and uploaded_by = v_uid
       and purpose = 'captions'
       and status = 'uploaded'
     for update;
    if v_upload.id is null then raise exception 'UPLOAD_NOT_READY'; end if;

    v_seen_languages := array_append(v_seen_languages, lower(v_language));
    v_caption_paths := array_append(v_caption_paths, v_upload.storage_path);
    if v_default then v_default_count := v_default_count + 1; end if;
  end loop;

  if array_length(v_caption_paths, 1) is not null and v_default_count = 0 then
    p_caption_tracks := jsonb_set(p_caption_tracks, '{0,isDefault}', 'true'::jsonb, true);
    v_default_count := 1;
  end if;
  if v_default_count > 1 then raise exception 'VALIDATION_FAILED'; end if;

  -- Serialise replacement with queueing. An old queued publication is handed
  -- back to the established abandoned-upload cleanup path below, never mixed
  -- with the new publication's artefacts.
  select r.available_until into v_old_available_until
    from public.session_recordings r
   where r.session_id = p_session_id
   for update;

  select array_remove(array_agg(x.path), null) into v_old_paths
    from (
      select r.storage_path as path
        from public.session_recordings r where r.session_id = p_session_id
      union all
      select c.storage_path
        from public.recording_caption_tracks c
        join public.session_recordings r on r.id = c.recording_id
       where r.session_id = p_session_id
    ) x;

  insert into public.session_recordings (
    session_id, storage_path, duration_seconds, uploaded_by,
    available_until, visible, captions_path, retention_days_snapshot,
    storage_cleanup_queued_at, storage_deleted_at
  ) values (
    p_session_id, v_video.storage_path, p_duration_seconds, v_uid,
    v_available_until, true,
    case when jsonb_array_length(coalesce(p_caption_tracks,'[]'::jsonb)) > 0
      then (
        select u.storage_path
          from jsonb_array_elements(p_caption_tracks) t
          join public.session_recording_uploads u on u.id = (t->>'uploadId')::uuid
         where coalesce((t->>'isDefault')::boolean, false)
         limit 1
      ) else null end,
    v_retention_days, null, null
  )
  on conflict (session_id) do update
    set storage_path = excluded.storage_path,
        duration_seconds = excluded.duration_seconds,
        uploaded_by = excluded.uploaded_by,
        available_until = excluded.available_until,
        visible = true,
        removal_requested_at = null,
        removal_reason = null,
        captions_path = excluded.captions_path,
        retention_days_snapshot = excluded.retention_days_snapshot,
        storage_cleanup_queued_at = null,
        storage_deleted_at = null
  returning id into v_recording_id;

  if v_old_available_until is not null then
    update public.recording_storage_cleanup_jobs
       set status = 'cancelled', lock_token = null, locked_at = null, updated_at = now()
     where recording_id = v_recording_id
       and available_until_snapshot = v_old_available_until
       and status = 'queued';
  end if;

  delete from public.recording_caption_tracks where recording_id = v_recording_id;

  for v_track in select value from jsonb_array_elements(coalesce(p_caption_tracks, '[]'::jsonb))
  loop
    select * into v_upload from public.session_recording_uploads
     where id = (v_track->>'uploadId')::uuid for update;
    insert into public.recording_caption_tracks (
      recording_id, language_code, label, storage_path, is_default, uploaded_by
    ) values (
      v_recording_id, v_track->>'languageCode', trim(v_track->>'label'),
      v_upload.storage_path, coalesce((v_track->>'isDefault')::boolean, false), v_uid
    );
    update public.session_recording_uploads
       set status = 'published', published_at = now()
     where id = v_upload.id;
  end loop;

  update public.session_recording_uploads
     set status = 'published', published_at = now()
   where id = v_video.id;

  update public.session_recording_uploads
     set status = 'abandoned', abandoned_at = now()
   where session_id = p_session_id
     and status = 'published'
     and storage_path = any(coalesce(v_old_paths, array[]::text[]))
     and storage_path <> v_video.storage_path
     and not (storage_path = any(coalesce(v_caption_paths, array[]::text[])));

  return v_recording_id;
end;
$$;

comment on function public.publish_recording_v2(uuid,uuid,integer,integer,jsonb) is
  '301. p_available_days remains only for compatibility and is ignored. The current platform retention setting is snapshotted at publication.';

-- The pre-053 path accepts raw storage paths and a caller-selected period.
-- Current code has used V2 for years; leaving this obsolete RPC callable
-- would create a second authority and let a mentor bypass the setting.
revoke all on function public.publish_recording(uuid,text,integer,integer,text) from public, anon, authenticated;

-- Expiry has always denied fresh playback; storage_deleted_at is a second
-- fail-closed guard if an object has already been removed by the sweep.
create or replace function public.recording_for_playback_v2(p_session_id uuid)
returns table (
  recording_id uuid,
  storage_path text,
  available_until timestamptz,
  duration_seconds int,
  captions_path text,
  caption_tracks jsonb,
  position_seconds int,
  playback_completed boolean,
  progress_updated_at timestamptz
)
language sql security definer set search_path = public stable as $$
  select r.id,
         r.storage_path,
         r.available_until,
         r.duration_seconds,
         r.captions_path,
         coalesce((
           select jsonb_agg(jsonb_build_object(
             'languageCode', c.language_code,
             'label', c.label,
             'storagePath', c.storage_path,
             'isDefault', c.is_default
           ) order by c.is_default desc, c.label asc)
             from public.recording_caption_tracks c
            where c.recording_id = r.id
         ), '[]'::jsonb),
         coalesce(p.position_seconds, 0),
         coalesce(p.completed, false),
         p.updated_at
    from public.session_recordings r
    left join public.recording_playback_progress p
      on p.recording_id = r.id and p.user_id = auth.uid()
   where r.session_id = p_session_id
     and r.visible = true
     and r.available_until > now()
     and r.storage_deleted_at is null
     and (
       exists (
         select 1 from public.session_participants sp
          where sp.session_id = r.session_id
            and sp.user_id = auth.uid()
            and sp.attended = true
       )
       or exists (
         select 1 from public.sessions s
          where s.id = r.session_id and s.mentor_id = auth.uid()
       )
     );
$$;

create or replace function public.recording_download_playback_eligible(
  p_recording_id uuid,
  p_user_id uuid default auth.uid()
) returns boolean
language sql stable security definer set search_path = public
as $$
  select p_user_id is not null and exists (
    select 1
      from public.session_recordings r
     where r.id = p_recording_id
       and r.visible = true
       and r.available_until > now()
       and r.storage_deleted_at is null
       and (
         exists (
           select 1 from public.session_participants sp
            where sp.session_id = r.session_id
              and sp.user_id = p_user_id
              and sp.attended = true
         )
         or exists (
           select 1 from public.sessions s
            where s.id = r.session_id and s.mentor_id = p_user_id
         )
       )
  );
$$;

create or replace function public.recording_download_grant_status(
  p_recording_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_granted boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_chain_on_for_user('enableRecordingDownloads', v_uid, 'learner') then
    return json_build_object('enabled', false, 'granted', false);
  end if;
  select exists (
    select 1 from public.recording_download_grants g
    join public.session_recordings r on r.id = g.recording_id
    where g.recording_id = p_recording_id
      and g.buyer_id = v_uid
      and g.revoked_at is null
      and r.visible
      and r.available_until > now()
      and r.storage_deleted_at is null
  ) into v_granted;
  return json_build_object('enabled', true, 'granted', v_granted);
end;
$$;

create or replace function public.recording_download_for_server(
  p_recording_id uuid,
  p_buyer_id uuid
) returns json
language plpgsql stable security definer set search_path = public
as $$
declare v_recording public.session_recordings%rowtype;
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  if not exists (
    select 1 from public.recording_download_grants g
    where g.recording_id = p_recording_id and g.buyer_id = p_buyer_id and g.revoked_at is null
  ) then raise exception 'FORBIDDEN'; end if;
  select * into v_recording from public.session_recordings
   where id = p_recording_id and visible and available_until > now() and storage_deleted_at is null;
  if not found then raise exception 'NOT_FOUND'; end if;
  return json_build_object('storage_path', v_recording.storage_path, 'recording_id', v_recording.id);
end;
$$;

-- The service queue owns deletion. It discovers only the current published
-- artefacts, records immutable availability snapshots, and leaves all class,
-- payment and grant rows intact.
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

  with expired as (
    select r.id, r.storage_path, r.captions_path, r.available_until
      from public.session_recordings r
     where r.available_until <= now()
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

  -- A replacement owns a fresh availability snapshot. Its superseded files
  -- are already covered by the established abandoned-upload cleaner, so a
  -- queued expiry job must not race that path.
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

create or replace function public.finish_recording_storage_cleanup(
  p_job_id uuid,
  p_lock_token uuid,
  p_success boolean,
  p_error text default null,
  p_retry_seconds integer default 60
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_job public.recording_storage_cleanup_jobs%rowtype;
  v_retry integer := greatest(60, least(coalesce(p_retry_seconds, 60), 86400));
begin
  if auth.uid() is not null or coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_job
    from public.recording_storage_cleanup_jobs
   where id = p_job_id and lock_token = p_lock_token and status = 'processing'
   for update;
  if not found then raise exception 'CONFLICT'; end if;

  if coalesce(p_success, false) then
    update public.recording_storage_cleanup_jobs
       set status = 'deleted', deleted_at = now(), last_error = null,
           locked_at = null, lock_token = null, updated_at = now()
     where id = v_job.id;

    update public.session_recordings r
       set storage_deleted_at = now()
     where r.id = v_job.recording_id
       and r.available_until = v_job.available_until_snapshot
       and r.storage_deleted_at is null
       and not exists (
         select 1 from public.recording_storage_cleanup_jobs j
          where j.recording_id = r.id
            and j.available_until_snapshot = r.available_until
            and j.status not in ('deleted', 'cancelled')
       );
  else
    update public.recording_storage_cleanup_jobs
       set status = 'queued', available_at = now() + make_interval(secs => v_retry),
           last_error = left(coalesce(nullif(btrim(p_error), ''), 'storage deletion failed'), 1000),
           locked_at = null, lock_token = null, updated_at = now()
     where id = v_job.id;
  end if;
end;
$$;

revoke all on function public.queue_expired_recording_storage_cleanup(integer) from public, anon, authenticated;
grant execute on function public.queue_expired_recording_storage_cleanup(integer) to service_role;
revoke all on function public.claim_recording_storage_cleanup(integer) from public, anon, authenticated;
grant execute on function public.claim_recording_storage_cleanup(integer) to service_role;
revoke all on function public.finish_recording_storage_cleanup(uuid,uuid,boolean,text,integer) from public, anon, authenticated;
grant execute on function public.finish_recording_storage_cleanup(uuid,uuid,boolean,text,integer) to service_role;
