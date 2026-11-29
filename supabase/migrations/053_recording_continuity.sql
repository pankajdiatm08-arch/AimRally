-- ═══════════════════════════════════════════════════════════════════════
--  053 — RECORDING CONTINUITY + MULTILINGUAL CAPTIONS
--
--  Playback progress is per learner, stored server-side and mirrored in
--  local storage by the player so a disconnect does not lose the last
--  meaningful second. Caption tracks are explicit rows rather than one
--  English-only path, and every path still has to complete the trusted
--  recording-upload reservation lifecycle introduced in 048.
-- ═══════════════════════════════════════════════════════════════════════

create table public.recording_playback_progress (
  recording_id       uuid not null references public.session_recordings(id) on delete cascade,
  user_id            uuid not null references public.profiles(id) on delete cascade,
  position_seconds   int not null default 0 check (position_seconds >= 0),
  duration_seconds   int check (duration_seconds is null or duration_seconds > 0),
  completed          boolean not null default false,
  updated_at         timestamptz not null default now(),
  primary key (recording_id, user_id)
);

create index idx_recording_progress_user
  on public.recording_playback_progress(user_id, updated_at desc);

alter table public.recording_playback_progress enable row level security;
create policy recording_progress_self_read on public.recording_playback_progress
for select using (user_id = auth.uid());
-- Writes go only through save_recording_progress, which repeats the
-- attendee/partner access rule. There is intentionally no direct write policy.

create table public.recording_caption_tracks (
  id              uuid primary key default gen_random_uuid(),
  recording_id    uuid not null references public.session_recordings(id) on delete cascade,
  language_code   text not null check (
    language_code ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$'
  ),
  label           text not null check (length(trim(label)) between 2 and 80),
  storage_path    text not null unique,
  is_default      boolean not null default false,
  uploaded_by     uuid not null references public.profiles(id) on delete restrict,
  created_at      timestamptz not null default now(),
  unique (recording_id, language_code)
);

create unique index idx_recording_one_default_caption
  on public.recording_caption_tracks(recording_id) where is_default;

alter table public.recording_caption_tracks enable row level security;
create policy recording_caption_partner_read on public.recording_caption_tracks
for select using (
  exists (
    select 1
      from public.session_recordings r
      join public.sessions s on s.id = r.session_id
     where r.id = recording_id and s.mentor_id = auth.uid()
  )
);
-- Learner caption paths are returned only from recording_for_playback so
-- access to the path and the recording share one decision.

-- Preserve the old single-caption rows as English tracks. This is safe to
-- rerun because the path is unique and the pair (recording, language) is unique.
insert into public.recording_caption_tracks (
  recording_id, language_code, label, storage_path, is_default, uploaded_by
)
select r.id, 'en', 'English', r.captions_path, true, r.uploaded_by
  from public.session_recordings r
 where r.captions_path is not null
   and r.uploaded_by is not null
on conflict do nothing;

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
  v_language text;
  v_label text;
  v_default boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then raise exception 'FORBIDDEN'; end if;
  if coalesce(p_available_days, 30) not between 1 and 365 then
    raise exception 'VALIDATION_FAILED';
  end if;
  if p_duration_seconds is not null and p_duration_seconds <= 0 then
    raise exception 'VALIDATION_FAILED';
  end if;
  if jsonb_typeof(coalesce(p_caption_tracks, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_caption_tracks, '[]'::jsonb)) > 8 then
    raise exception 'VALIDATION_FAILED';
  end if;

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
    -- A predictable default is better than depending on browser order.
    p_caption_tracks := jsonb_set(p_caption_tracks, '{0,isDefault}', 'true'::jsonb, true);
    v_default_count := 1;
  end if;
  if v_default_count > 1 then raise exception 'VALIDATION_FAILED'; end if;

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
    available_until, visible, captions_path
  ) values (
    p_session_id, v_video.storage_path, p_duration_seconds, v_uid,
    now() + make_interval(days => coalesce(p_available_days, 30)), true,
    case when jsonb_array_length(coalesce(p_caption_tracks,'[]'::jsonb)) > 0
      then (
        select u.storage_path
          from jsonb_array_elements(p_caption_tracks) t
          join public.session_recording_uploads u on u.id = (t->>'uploadId')::uuid
         where coalesce((t->>'isDefault')::boolean, false)
         limit 1
      ) else null end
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
  returning id into v_recording_id;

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

  -- Mark every superseded path for the bounded storage cleanup job. Keep
  -- only the new video and new caption paths.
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

-- Same reason as 045: this widens the return type again (recording_id,
-- caption_tracks, position_seconds, playback_completed), and `create or
-- replace` cannot. Drop first.
drop function if exists public.recording_for_playback(uuid);

create function public.recording_for_playback(p_session_id uuid)
returns table (
  recording_id uuid,
  storage_path text,
  available_until timestamptz,
  duration_seconds int,
  captions_path text,
  caption_tracks jsonb,
  position_seconds int,
  playback_completed boolean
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
           ) order by c.is_default desc, c.label)
             from public.recording_caption_tracks c
            where c.recording_id = r.id
         ), '[]'::jsonb),
         coalesce(p.position_seconds, 0),
         coalesce(p.completed, false)
    from public.session_recordings r
    left join public.recording_playback_progress p
      on p.recording_id = r.id and p.user_id = auth.uid()
   where r.session_id = p_session_id
     and r.visible = true
     and r.available_until > now()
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

create or replace function public.save_recording_progress(
  p_session_id uuid,
  p_position_seconds int,
  p_duration_seconds int default null,
  p_completed boolean default false
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_recording public.session_recordings%rowtype;
  v_position int;
  v_duration int;
  v_completed boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_position_seconds is null or p_position_seconds < 0 then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_recording from public.session_recordings
   where session_id = p_session_id
     and visible = true
     and available_until > now();
  if v_recording.id is null then raise exception 'NOT_FOUND'; end if;

  if not (
    exists (
      select 1 from public.session_participants sp
       where sp.session_id = p_session_id and sp.user_id = v_uid and sp.attended = true
    ) or exists (
      select 1 from public.sessions s where s.id = p_session_id and s.mentor_id = v_uid
    )
  ) then raise exception 'FORBIDDEN'; end if;

  v_duration := coalesce(v_recording.duration_seconds, p_duration_seconds);
  if v_duration is not null and v_duration <= 0 then raise exception 'VALIDATION_FAILED'; end if;
  v_position := case when v_duration is null then p_position_seconds
                     else least(p_position_seconds, v_duration) end;
  v_completed := coalesce(p_completed, false)
                 or (v_duration is not null and v_position >= greatest(v_duration - 10, 0));

  insert into public.recording_playback_progress (
    recording_id, user_id, position_seconds, duration_seconds, completed, updated_at
  ) values (
    v_recording.id, v_uid, v_position, v_duration, v_completed, now()
  )
  on conflict (recording_id, user_id) do update
    set position_seconds = excluded.position_seconds,
        duration_seconds = coalesce(excluded.duration_seconds, recording_playback_progress.duration_seconds),
        completed = recording_playback_progress.completed or excluded.completed,
        updated_at = now();

  return json_build_object(
    'recording_id', v_recording.id,
    'position_seconds', v_position,
    'duration_seconds', v_duration,
    'completed', v_completed
  );
end;
$$;

revoke all on function public.publish_recording_v2(uuid,uuid,int,int,jsonb) from public;
grant execute on function public.publish_recording_v2(uuid,uuid,int,int,jsonb) to authenticated;
revoke all on function public.save_recording_progress(uuid,int,int,boolean) from public;
grant execute on function public.save_recording_progress(uuid,int,int,boolean) to authenticated;

insert into public.feature_flags (
  key, enabled, description, label, category, risk_level, lifecycle,
  learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
) values
  ('enablePlaybackResume', true,
   'Persist recording progress per learner and resume after refresh, reconnect or device change.',
   'Resume recording playback', 'delivery', 'low', 'active', null, null, false, false, true),
  ('enableMultilingualSubtitles', true,
   'Publish multiple WebVTT subtitle tracks and let the viewer change language during playback.',
   'Multilingual subtitles', 'delivery', 'low', 'active', null, null, false, false, true)
on conflict (key) do update set
  description = excluded.description, label = excluded.label,
  category = excluded.category, risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle, is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected;
