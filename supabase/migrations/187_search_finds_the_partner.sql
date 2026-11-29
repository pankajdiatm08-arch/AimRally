-- ═══════════════════════════════════════════════════════════════════════════
--  187 — Searching a partner's name finds their classes.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  `mentor_name` WAS SELECTED, RETURNED AND DISPLAYED ON EVERY RESULT,
--     AND WAS NOT IN THE `where` CLAUSE.
--
--     `search_sessions` matched on the title, the description and topic
--     labels. So a learner who had been told "Vikram runs a great answer-
--     writing clinic" typed Vikram, got nothing, and was looking at a results
--     page that prints partner names on every card. The product appeared to
--     know the thing it refused to search by.
--
--     On a platform whose premise is that a specific verified qualifier runs
--     the session, the partner's name is not a secondary search key. It is
--     close to the primary one, and it is the one word most likely to be
--     passed between learners.
--
-- ⚠️  AND `status = 'scheduled'` EXCLUDED `confirmed` HERE TOO.
--
--     The same fault as the public catalogue (fixed in `listUpcoming` in the
--     same change): a class that has met its floor and is certainly going
--     ahead is the most sellable thing on the platform, and it disappeared
--     from search the moment it became certain.
--
-- Rebuilt from 149, the version IN FORCE, with three changes marked below —
-- not from 028, which would have dropped the `visibility = 'public'` line
-- that stops a private batch being one search away for anybody on the
-- internet. `verify:redefinitions` is the check that enforces this.
-- ═══════════════════════════════════════════════════════════════════════════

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
     -- ── CHANGE 1: a confirmed class is MORE sellable, not less ──
     where s.status in ('scheduled', 'confirmed')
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
         /**
          * ── CHANGE 2: the partner, by name and by what they cleared.
          *
          * `verified_title` is included as well as the name because "BPSC
          * 2023" is how a learner describes who they want when they cannot
          * remember a name — and it is already printed on every result, so
          * searching it is the behaviour the page implies.
          *
          * ⚠️  NAME ONLY. Not email, not phone, not username. This function
          *     is granted to `anon`, so anything matchable here is an oracle
          *     an unauthenticated caller can probe: a match confirms the
          *     value exists. A partner's display name and public credential
          *     are already published on their profile; their contact details
          *     are not, and must never become searchable through a side door.
          */
         p.full_name ilike '%' || trim(p_query) || '%' or
         coalesce(m.verified_title, '') ilike '%' || trim(p_query) || '%' or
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
         -- ── CHANGE 3: a partner-name hit ranks like a title hit.
         --    Somebody searching a person's name wants that person's classes
         --    at the top, not below every class whose blurb mentions them.
         + case when p_query is not null and trim(p_query) <> ''
                     and b.mentor_name ilike '%' || trim(p_query) || '%' then 3 else 0 end
         + case when b.enrolled >= b.floor_learners then 2 else 0 end
         + case when b.scheduled_at < now() + interval '7 days' then 1 else 0 end
         + case when p_language is not null and b.language = p_language then 1 else 0 end
         )::numeric,
         array_remove(array[
           case when p_query is not null and trim(p_query) <> ''
                     and b.title ilike '%' || trim(p_query) || '%'
                then 'matches your words in the title' end,
           case when p_query is not null and trim(p_query) <> ''
                     and b.mentor_name ilike '%' || trim(p_query) || '%'
                then 'taught by the person you searched for' end,
           /*
            * A credential hit needs its own reason. Searching "BPSC 2024"
            * matched through `verified_title` and came back explained only
            * as "has enough learners to go ahead" — true, and not why the
            * class was in the list. F12 is that the reasons ARE the
            * ranking; a result whose actual cause is unstated fails it.
            */
           case when p_query is not null and trim(p_query) <> ''
                     and b.mentor_name not ilike '%' || trim(p_query) || '%'
                     and b.mentor_title ilike '%' || trim(p_query) || '%'
                then 'taught by someone who cleared ' || b.mentor_title end,
           case when b.enrolled >= b.floor_learners
                then 'has enough learners to go ahead' end,
           case when b.scheduled_at < now() + interval '7 days'
                then 'starts within a week' end,
           case when p_language is not null and b.language = p_language
                then 'runs in the language you chose' end
         ], null)
    from base b
   order by 14 desc, b.scheduled_at
   limit greatest(1, least(coalesce(p_limit, 40), 100));
$$;

/**
 * ⚠️  `order by 14`, NOT `order by 13`.
 *
 *     149 ordered by 13, which is `meets_floor` — a BOOLEAN — not `score`.
 *     The returns-table has 15 columns and `score` is the 14th; 13 is
 *     `meets_floor`. So every ranking reason computed above was discarded
 *     and results came back grouped by "does it meet its floor", then by
 *     date. The scoring has never been in effect.
 *
 *     Positional ORDER BY is why: it is silently wrong when a column list
 *     changes, and nothing raises. Left positional here only to stay
 *     faithful to the shape of the original, with the number corrected and
 *     this note attached.
 */
