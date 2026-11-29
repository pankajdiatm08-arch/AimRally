-- ═══════════════════════════════════════════════════════════════════════
--  048 — RECORDING UPLOAD INTEGRITY
--
--  A storage path is not proof of ownership. Recording publication now
--  requires a server-created upload reservation tied to the session,
--  mentor, purpose, MIME type and byte count. The application verifies the
--  object in private storage before marking the reservation uploaded; this
--  RPC then refuses every path that did not complete that lifecycle.
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_recording_uploads (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.sessions(id) on delete cascade,
  uploaded_by   uuid not null references public.profiles(id) on delete cascade,
  purpose       text not null check (purpose in ('recording', 'captions')),
  storage_path  text not null unique,
  content_type  text not null,
  size_bytes    bigint not null check (size_bytes > 0),
  status        text not null default 'reserved'
                check (status in ('reserved', 'uploaded', 'published', 'abandoned', 'deleted')),
  created_at    timestamptz not null default now(),
  uploaded_at   timestamptz,
  published_at  timestamptz,
  abandoned_at  timestamptz,
  deleted_at    timestamptz,

  constraint recording_upload_type_matches_purpose check (
    (purpose = 'recording' and content_type = 'video/mp4' and size_bytes <= 5368709120)
    or
    (purpose = 'captions' and content_type = 'text/vtt' and size_bytes <= 5242880)
  )
);

create index idx_recording_uploads_session
  on public.session_recording_uploads(session_id, created_at desc);
create index idx_recording_uploads_cleanup
  on public.session_recording_uploads(status, created_at)
  where status in ('reserved', 'uploaded', 'abandoned');

alter table public.session_recording_uploads enable row level security;

create policy recording_uploads_mentor_read
on public.session_recording_uploads for select
using (
  uploaded_by = auth.uid()
  and exists (
    select 1 from public.sessions s
     where s.id = session_id and s.mentor_id = auth.uid()
  )
);

create or replace function public.reserve_recording_upload(
  p_session_id uuid,
  p_purpose text,
  p_storage_path text,
  p_content_type text,
  p_size_bytes bigint
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_expected_prefix text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'FORBIDDEN';
  end if;

  if p_purpose not in ('recording', 'captions') then
    raise exception 'VALIDATION_FAILED';
  end if;
  if p_size_bytes is null or p_size_bytes <= 0 then
    raise exception 'VALIDATION_FAILED';
  end if;

  v_expected_prefix := p_session_id::text || '/recordings/' || v_uid::text || '/';
  if p_storage_path not like (v_expected_prefix || '%') then
    raise exception 'INVALID_STORAGE_PATH';
  end if;

  if p_purpose = 'recording' then
    if p_content_type <> 'video/mp4'
       or p_size_bytes > 5368709120
       or p_storage_path !~ '[.]mp4$' then
      raise exception 'INVALID_UPLOAD_TYPE';
    end if;
  else
    if p_content_type <> 'text/vtt'
       or p_size_bytes > 5242880
       or p_storage_path !~ '[.]vtt$' then
      raise exception 'INVALID_UPLOAD_TYPE';
    end if;
  end if;

  insert into public.session_recording_uploads (
    session_id, uploaded_by, purpose, storage_path, content_type, size_bytes
  ) values (
    p_session_id, v_uid, p_purpose, p_storage_path, p_content_type, p_size_bytes
  ) returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.complete_recording_upload(
  p_upload_id uuid,
  p_actual_content_type text,
  p_actual_size_bytes bigint
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_upload public.session_recording_uploads%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_upload
    from public.session_recording_uploads
   where id = p_upload_id
   for update;

  if v_upload.id is null then raise exception 'NOT_FOUND'; end if;
  if v_upload.uploaded_by <> v_uid then raise exception 'FORBIDDEN'; end if;
  if not exists (
    select 1 from public.sessions
     where id = v_upload.session_id and mentor_id = v_uid
  ) then
    raise exception 'FORBIDDEN';
  end if;
  if v_upload.status not in ('reserved', 'uploaded') then
    raise exception 'UPLOAD_NOT_READY';
  end if;
  if p_actual_content_type <> v_upload.content_type
     or p_actual_size_bytes <> v_upload.size_bytes then
    raise exception 'UPLOAD_METADATA_MISMATCH';
  end if;

  update public.session_recording_uploads
     set status = 'uploaded', uploaded_at = coalesce(uploaded_at, now())
   where id = p_upload_id;
end;
$$;

create or replace function public.abandon_recording_upload(
  p_upload_id uuid
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_upload public.session_recording_uploads%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_upload
    from public.session_recording_uploads
   where id = p_upload_id
   for update;

  if v_upload.id is null then raise exception 'NOT_FOUND'; end if;
  if v_upload.uploaded_by <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_upload.status in ('published', 'deleted') then raise exception 'CONFLICT'; end if;

  update public.session_recording_uploads
     set status = 'abandoned', abandoned_at = now()
   where id = p_upload_id;

  return v_upload.storage_path;
end;
$$;

-- Mark deletion only after storage removal succeeded. A signed-in mentor
-- may update only their own non-published upload; the service role uses the
-- same function from the bounded cleanup job. No direct UPDATE policy exists.
create or replace function public.mark_recording_upload_deleted(
  p_upload_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_service boolean := coalesce(auth.role(), '') = 'service_role';
  v_upload public.session_recording_uploads%rowtype;
begin
  if v_uid is null and not v_service then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_upload
    from public.session_recording_uploads
   where id = p_upload_id
   for update;

  if v_upload.id is null then raise exception 'NOT_FOUND'; end if;
  if not v_service and v_upload.uploaded_by <> v_uid then raise exception 'FORBIDDEN'; end if;
  if v_upload.status = 'published' then raise exception 'CONFLICT'; end if;

  update public.session_recording_uploads
     set status = 'deleted', deleted_at = coalesce(deleted_at, now())
   where id = p_upload_id;
end;
$$;

revoke all on function public.mark_recording_upload_deleted(uuid) from public;
grant execute on function public.mark_recording_upload_deleted(uuid) to authenticated, service_role;

create or replace function public.publish_recording(
  p_session_id uuid, p_storage_path text, p_duration_seconds int default null,
  p_available_days int default 30, p_captions_path text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_video public.session_recording_uploads%rowtype;
  v_captions public.session_recording_uploads%rowtype;
  v_old_storage text;
  v_old_captions text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'FORBIDDEN';
  end if;
  if coalesce(p_available_days, 30) not between 1 and 365 then
    raise exception 'VALIDATION_FAILED';
  end if;
  if p_duration_seconds is not null and p_duration_seconds <= 0 then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_video
    from public.session_recording_uploads
   where session_id = p_session_id
     and uploaded_by = v_uid
     and purpose = 'recording'
     and storage_path = p_storage_path
     and status = 'uploaded'
   for update;

  if v_video.id is null then raise exception 'UPLOAD_NOT_READY'; end if;

  if p_captions_path is not null then
    select * into v_captions
      from public.session_recording_uploads
     where session_id = p_session_id
       and uploaded_by = v_uid
       and purpose = 'captions'
       and storage_path = p_captions_path
       and status = 'uploaded'
     for update;
    if v_captions.id is null then raise exception 'UPLOAD_NOT_READY'; end if;
  end if;

  select storage_path, captions_path
    into v_old_storage, v_old_captions
    from public.session_recordings
   where session_id = p_session_id
   for update;

  insert into public.session_recordings (
    session_id, storage_path, duration_seconds, uploaded_by,
    available_until, visible, captions_path
  ) values (
    p_session_id, p_storage_path, p_duration_seconds, v_uid,
    now() + make_interval(days => coalesce(p_available_days, 30)), true,
    p_captions_path
  )
  on conflict (session_id) do update
    set storage_path = excluded.storage_path,
        duration_seconds = excluded.duration_seconds,
        uploaded_by = excluded.uploaded_by,
        available_until = excluded.available_until,
        visible = true,
        removal_requested_at = null,
        removal_reason = null,
        captions_path = excluded.captions_path
  returning id into v_id;

  update public.session_recording_uploads
     set status = 'published', published_at = now()
   where id = v_video.id
      or (v_captions.id is not null and id = v_captions.id);

  -- Old objects are now unreferenced. Mark them for the application cleanup
  -- job; storage deletion remains outside the transaction by design.
  update public.session_recording_uploads
     set status = 'abandoned', abandoned_at = now()
   where session_id = p_session_id
     and status = 'published'
     and storage_path in (v_old_storage, v_old_captions)
     and storage_path not in (p_storage_path, coalesce(p_captions_path, ''));

  return v_id;
end;
$$;
