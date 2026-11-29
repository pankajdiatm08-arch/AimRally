-- ═══════════════════════════════════════════════════════════════════════
-- 058 — PRECISE CROSS-DEVICE PLAYBACK RESUME
--
-- The original playback projection returned a position but not the time at
-- which it was saved. A browser with an older local position could not tell
-- whether the server had newer progress from another device. V2 includes the
-- server timestamp so the player can deterministically choose the newest fact.
-- ═══════════════════════════════════════════════════════════════════════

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
           ) order by c.is_default desc, c.label)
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

revoke all on function public.recording_for_playback_v2(uuid) from public;
grant execute on function public.recording_for_playback_v2(uuid) to authenticated;
