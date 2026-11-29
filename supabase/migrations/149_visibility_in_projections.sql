-- ═══════════════════════════════════════════════════════════════════════
--  149 — VISIBILITY IN THE PROJECTIONS THAT BYPASS RLS
-- ═══════════════════════════════════════════════════════════════════════
--  148 added `visibility` and narrowed the read policies. That is not
--  enough on its own, and the gap is the dangerous kind: every discovery
--  surface in this codebase is a `security definer` function, and a
--  security-definer function does not see RLS at all. So an unlisted or
--  roster-only class stayed fully visible in search, in recommendations and
--  in the digest, while the class page itself was correctly restricted —
--  the worst shape for a privacy control, because it looks like it works.
--
--  A sweep of every path that returns a list of sessions or campaigns found
--  the surface is much larger than the one query I had filtered:
--
--    search_sessions                  granted to `anon`, the primary path
--    suggested_next                   the progress/passport suggestions
--    series_summary                   the series and checkout surface
--    recommend_learning_feed          + four wrappers that inherit from it
--    generate_due_recommendation_digests   writes leaked rows to a table
--    mentor_opportunity_feed          the partner-side campaign feed
--    cohort_session_list              roster surface, needs its own rule
--
--  This migration does the three whose whole text is reproduced verbatim
--  below with exactly ONE predicate added each, so a reviewer can diff them
--  against 028/025/032 and see nothing else moved. The remainder follow in
--  150 rather than being rushed in alongside: they are large functions and a
--  transcription slip in a ranking expression is not something a test here
--  would catch.
--
--  ⚠️  NO OUTPUT COLUMN IS ADDED ANYWHERE IN THIS FILE. `search_sessions`
--      ends with `order by 13 desc`, an ordinal referring to the score
--      column. Adding a returned column would silently re-point that at
--      something else and reorder every search result in the product.
-- ═══════════════════════════════════════════════════════════════════════

-- ── search_sessions — verbatim from 028, plus `s.visibility = 'public'` ──

create or replace function public.search_sessions(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_max_price_paise int default null,
  p_free_only boolean default false,
  p_limit int default 40
)
returns table (
  session_id uuid, title text, vertical_key text, language text,
  price_paise int, scheduled_at timestamptz, timezone text,
  mentor_id uuid, mentor_name text, mentor_title text,
  enrolled int, capacity int, meets_floor boolean,
  score numeric, rank_reasons text[]
)
language sql security definer set search_path = public stable as $$
  with base as (
    select s.id, s.title, s.vertical_key, s.language, s.price_paise,
           s.scheduled_at, s.timezone, s.mentor_id,
           p.full_name as mentor_name,
           coalesce(m.verified_title, 'Mentor') as mentor_title,
           (select count(*) from public.session_participants sp
             where sp.session_id = s.id and sp.seat_status <> 'released')::int as enrolled,
           s.capacity, s.floor_learners
      from public.sessions s
      join public.verticals v on v.key = s.vertical_key and v.enabled = true
      join public.profiles p on p.id = s.mentor_id
      left join public.mentor_profiles m on m.user_id = s.mentor_id
     where s.status = 'scheduled'
       -- ⚠️  149. THE ONE ADDED LINE. This function is granted to `anon`,
       --     so without it a private batch is one search away for anybody
       --     on the internet.
       and s.visibility = 'public'
       and s.scheduled_at > now()
       and (p_vertical is null or s.vertical_key = p_vertical)
       and (p_language is null or s.language = p_language)
       and (p_free_only is not true or s.price_paise = 0)
       and (p_max_price_paise is null or s.price_paise <= p_max_price_paise)
       and (
         p_query is null or trim(p_query) = '' or
         s.title ilike '%' || trim(p_query) || '%' or
         coalesce(s.description, '') ilike '%' || trim(p_query) || '%' or
         -- `topics` is keyed by slug, not id (migration 026), and a
         -- blocked topic must not pull a session into results.
         exists (
           select 1 from public.session_topics st
             join public.topics t on t.slug = st.topic_slug
            where st.session_id = s.id
              and t.status = 'active'
              and t.label ilike '%' || trim(p_query) || '%'
         )
       )
  )
  select b.id, b.title, b.vertical_key, b.language, b.price_paise,
         b.scheduled_at, b.timezone, b.mentor_id, b.mentor_name, b.mentor_title,
         b.enrolled, b.capacity, (b.enrolled >= b.floor_learners),
         (
           case when p_query is not null and trim(p_query) <> ''
                     and b.title ilike '%' || trim(p_query) || '%' then 3 else 0 end
         + case when b.enrolled >= b.floor_learners then 2 else 0 end
         + case when b.scheduled_at < now() + interval '7 days' then 1 else 0 end
         + case when p_language is not null and b.language = p_language then 1 else 0 end
         )::numeric,
         array_remove(array[
           case when p_query is not null and trim(p_query) <> ''
                     and b.title ilike '%' || trim(p_query) || '%'
                then 'matches your words in the title' end,
           case when b.enrolled >= b.floor_learners
                then 'has enough learners to go ahead' end,
           case when b.scheduled_at < now() + interval '7 days'
                then 'starts within a week' end,
           case when p_language is not null and b.language = p_language
                then 'runs in the language you chose' end
         ], null)
    from base b
   order by 13 desc, b.scheduled_at
   limit greatest(1, least(coalesce(p_limit, 40), 100));
$$;

-- ── suggested_next — verbatim from 025, plus the same predicate ─────────

create or replace function public.suggested_next(p_user_id uuid, p_limit int default 6)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is distinct from p_user_id and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  return (
    select coalesce(json_agg(x order by x.scheduled_at), '[]'::json) from (
      select s.id, s.title, s.vertical_key, s.scheduled_at, s.timezone,
             s.price_paise, s.mentor_id, p.full_name as mentor_name,
             mp.verified_title,
             (s.mentor_id in (select f.mentor_id from public.mentor_follows f
                               where f.follower_id = p_user_id)) as following_mentor
        from public.sessions s
        left join public.profiles p on p.id = s.mentor_id
        left join public.mentor_profiles mp on mp.user_id = s.mentor_id
       where s.status in ('scheduled','confirmed')
         -- ⚠️  149. A suggestion is an invitation to a class the learner is
         --     not in yet, so an unlisted or roster class has no business
         --     here even for somebody who could reach it by link.
         and s.visibility = 'public'
         and s.scheduled_at > now()
         and s.vertical_key in (
           select distinct s2.vertical_key
             from public.session_participants sp2
             join public.sessions s2 on s2.id = sp2.session_id
            where sp2.user_id = p_user_id and s2.status = 'completed')
         -- Not one they are already in.
         and not exists (
           select 1 from public.session_participants sp3
            where sp3.session_id = s.id and sp3.user_id = p_user_id
              and sp3.seat_status <> 'released')
         -- Not blocked in either direction.
         and not public.is_blocked_between(p_user_id, s.mentor_id)
       limit p_limit
    ) x);
end;
$$;

-- ── series_summary — verbatim from 032, plus an ENTITLEMENT gate ────────
--
--  ⚠️  A DIFFERENT FIX FROM THE OTHER TWO, BECAUSE IT IS NOT A LISTING.
--
--      This takes one series id, so it is a read-by-id like the class page —
--      and an unlisted series must keep working from a shared link. What it
--      must not do is answer for a ROSTER series to somebody outside the
--      roster, which it would, because security definer skips the policy
--      148 just narrowed. So the gate mirrors that policy rather than
--      filtering on 'public'.

create or replace function public.series_summary(p_series_id uuid)
returns table (
  series_id uuid, title text, cadence text, occurrences int, price_paise int,
  next_at timestamptz, remaining int, enrolled int
)
language sql security definer set search_path = public stable as $$
  select s.id, s.title, s.cadence, s.occurrences, s.price_paise,
         (select min(x.scheduled_at) from public.sessions x
           where x.series_id = s.id and x.scheduled_at > now()
             and x.status in ('scheduled', 'confirmed')),
         (select count(*)::int from public.sessions x
           where x.series_id = s.id and x.scheduled_at > now()
             and x.status in ('scheduled', 'confirmed')),
         (select count(*)::int from public.series_enrolments e where e.series_id = s.id)
    from public.session_series s
   where s.id = p_series_id
     and (
       s.mentor_id = auth.uid()
       or public.is_admin()
       or s.visibility in ('public','unlisted')
       or exists (
         select 1 from public.sessions x
          where x.series_id = s.id and public.can_see_roster_session(x.id)
       )
     );
$$;
