-- ═══════════════════════════════════════════════════════════════════════
--  RECORDING CAPTIONS  (J3 — external audit, accessibility)
-- ═══════════════════════════════════════════════════════════════════════
--
--  A static scan flagged `RecordingPlayer.tsx`'s <video> for having no
--  captions track. The honest fix is not a transcription pipeline — no
--  such service is configured (STATUS.md), and there is nowhere yet that
--  even uploads a recording. The honest fix is that a captions file has
--  nowhere to attach even once one exists. This closes that: a nullable
--  path, signed the same way the recording itself is (rule 9), that rides
--  along end to end. Nothing here manufactures a transcript.

alter table public.session_recordings
  add column captions_path text;

create or replace function public.publish_recording(
  p_session_id uuid, p_storage_path text, p_duration_seconds int default null,
  p_available_days int default 30, p_captions_path text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.sessions where id = p_session_id and mentor_id = v_uid
  ) then
    raise exception 'FORBIDDEN';
  end if;

  insert into public.session_recordings (
    session_id, storage_path, duration_seconds, uploaded_by,
    available_until, visible, captions_path
  ) values (
    p_session_id, p_storage_path, p_duration_seconds, v_uid,
    now() + make_interval(days => greatest(coalesce(p_available_days, 30), 1)), true,
    p_captions_path
  )
  on conflict (session_id) do update
    set storage_path     = excluded.storage_path,
        duration_seconds = excluded.duration_seconds,
        uploaded_by      = excluded.uploaded_by,
        available_until  = excluded.available_until,
        visible          = true,
        removal_requested_at = null,
        captions_path    = excluded.captions_path
  returning id into v_id;

  return v_id;
end;
$$;

/**
 * ⚠️  `create or replace` CANNOT ADD A COLUMN TO A RETURN TYPE.
 *
 *     029 defined this as `returns table (storage_path, available_until,
 *     duration_seconds)`. Adding `captions_path` changes the return type, and
 *     Postgres refuses:
 *
 *         cannot change return type of existing function
 *         HINT: Use DROP FUNCTION ... first.
 *
 *     The migration was rejected outright, taking 053 and 058 with it —
 *     recording continuity and playback resume. It would have worked on a
 *     database where 029 had never run, which is to say nowhere.
 *
 *     `drop` then `create`, not `create or replace`. Safe because nothing
 *     depends on the old signature at this point in the sequence, and the
 *     grants below are re-issued after.
 */
drop function if exists public.recording_for_playback(uuid);

create function public.recording_for_playback(p_session_id uuid)
returns table (
  storage_path text, available_until timestamptz, duration_seconds int,
  captions_path text
)
language sql security definer set search_path = public stable as $$
  select r.storage_path, r.available_until, r.duration_seconds, r.captions_path
    from public.session_recordings r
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
