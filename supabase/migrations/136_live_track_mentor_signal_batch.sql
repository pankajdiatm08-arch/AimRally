-- =====================================================================
-- 136 - Live Track mentor signals in one public-safe batch
--
-- Live Track needs only the same narrow public facts already exposed by
-- get_public_mentor. Calling that RPC once (plus credentials_of once) per
-- card creates an avoidable N+1 on landing/discovery pages. This projection
-- batches at most 30 requested mentors and intentionally exposes NO contact
-- data, private verification evidence or internal identifiers beyond the
-- already-public mentor UUID.
-- =====================================================================

create or replace function public.live_track_mentor_signals(p_mentor_ids uuid[])
returns table(
  user_id uuid,
  full_name text,
  verified_title text,
  sessions_completed int,
  learners_taught int,
  rating_count int,
  rating_avg numeric,
  reliability_bps int
)
language sql
stable
security definer
set search_path = public
as $$
  with requested as (
    select distinct x.user_id
    from unnest(coalesce(p_mentor_ids, '{}'::uuid[])) as x(user_id)
    where x.user_id is not null
    limit 30
  ), public_rows as (
    select r.user_id, public.get_public_mentor(r.user_id) as profile
    from requested r
  )
  select
    p.user_id,
    p.profile->>'full_name' as full_name,
    p.profile->>'verified_title' as verified_title,
    coalesce((p.profile->>'sessions_completed')::int, 0) as sessions_completed,
    coalesce((p.profile->>'learners_taught')::int, 0) as learners_taught,
    coalesce((p.profile->>'rating_count')::int, 0) as rating_count,
    nullif(p.profile->>'rating_avg', '')::numeric as rating_avg,
    nullif(p.profile#>>'{reliability,reliability_bps}', '')::int as reliability_bps
  from public_rows p
  where p.profile is not null;
$$;

comment on function public.live_track_mentor_signals(uuid[]) is
  'Public-safe batch of mentor trust signals for Live Track ranking; max 30 input mentors, no contact/private verification data.';

revoke all on function public.live_track_mentor_signals(uuid[]) from public;
grant execute on function public.live_track_mentor_signals(uuid[]) to anon, authenticated;
