-- ═══════════════════════════════════════════════════════════════════════════
--  193 — Find classes by the state they are actually in.
-- ═══════════════════════════════════════════════════════════════════════════
--
--  Asked for directly: "open campaign which has started or date is past —
--  in progress; if scheduled date is future or class not started — open;
--  class full; session done — completed; and learner or mentor should be
--  able to search based on these statuses."
--
-- ⚠️  THE STATE IS DERIVED, AND `sessions.status` IS NOT IT.
--
--     `status` is what the mentor and the sweeps last wrote. It is routinely
--     `scheduled` for a class that ran a week ago — that is the defect 186
--     exists for — so a filter keyed on it would let somebody search for
--     "open" and receive classes that finished. The state comes from the
--     clock and the seats, exactly as `classState` computes it in TypeScript.
--
-- ⚠️  ONE DEFINITION PER SIDE, AND THEY ARE ASSERTED TO AGREE.
--
--     `session_state` here is the SQL twin of `src/lib/sessions/classState.ts`.
--     Two independent implementations of a lifecycle is how "11 seats left ·
--     will run" happened on a finished class, so `classState.test.ts` reads
--     this file and fails if the two drift apart.
--
-- ⚠️  BACKWARD COMPATIBLE BY DEFAULT. `p_states => null` keeps the existing
--     behaviour exactly — upcoming, public, enabled-vertical only. A caller
--     that passes nothing cannot suddenly start receiving finished classes,
--     which would republish every past class into the catalogue.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.session_state(p_session_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when s.status = 'cancelled' then 'cancelled'
    when s.status = 'completed' then 'completed'
    when public.session_ends_at(s.id) <= now() then 'completed'
    when s.scheduled_at <= now() then 'in_progress'
    when public.seats_taken(s.id) >= s.capacity then 'full'
    else 'open'
  end
  from public.sessions s
  where s.id = p_session_id;
$$;

revoke all on function public.session_state(uuid) from public;
grant execute on function public.session_state(uuid) to anon, authenticated, service_role;

comment on function public.session_state(uuid) is
  'open | full | in_progress | completed | cancelled, derived from the clock '
  'and the seats. NOT sessions.status, which is routinely stale (193). The '
  'SQL twin of classState.ts; classState.test.ts asserts they agree.';

/**
 * ⚠️  DROP THE OLD SIGNATURE FIRST. ADDING A PARAMETER DOES NOT REPLACE A
 *     FUNCTION — IT CREATES A SECOND ONE.
 *
 *     `create or replace function` matches on the ARGUMENT SIGNATURE. Adding
 *     `p_states` produced a 7-argument `search_sessions` alongside 187's
 *     6-argument one, and Postgres then refuses an ambiguous call with
 *     `42725: function public.search_sessions() is not unique`.
 *
 *     Because both have defaults for every parameter, a call is ambiguous
 *     even with no arguments at all — so this would have broken `/search`
 *     for every visitor, signed in or not, the moment it reached real
 *     Postgres.
 *
 *     Caught by `npm run test:bridge`, which calls every function and
 *     classifies failures by SQLSTATE. It is the same gate that caught 164,
 *     065, 117, 060 and 125, and this is the sixth. A migration applying
 *     cleanly still proves nothing about whether its functions can be
 *     called.
 */
drop function if exists public.search_sessions(text, text, text, int, boolean, int);

/**
 * `search_sessions` — 187's body, plus a state filter.
 *
 * ⚠️  DIFFED AGAINST 187, THE VERSION IN FORCE: it added the partner name
 *     and credential to the predicate, `confirmed` to the status set, the
 *     partner-hit ranking and the `order by 14` fix (149 ordered by 13,
 *     which is `meets_floor` — a boolean — so the scoring had never applied).
 *     Rebuilding from 149 or 028 would silently drop all of that.
 */
create or replace function public.search_sessions(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_max_price_paise int default null,
  p_free_only boolean default false,
  p_limit int default 40,
  p_states text[] default null
)
returns table (
  session_id uuid, title text, vertical_key text, language text,
  price_paise int, scheduled_at timestamptz, timezone text,
  mentor_id uuid, mentor_name text, mentor_title text,
  enrolled int, capacity int, meets_floor boolean,
  score numeric, rank_reasons text[], state text
)
language sql security definer set search_path = public stable as $$
  with base as (
    select s.id, s.title, s.vertical_key, s.language, s.price_paise,
           s.scheduled_at, s.timezone, s.mentor_id,
           p.full_name as mentor_name,
           coalesce(m.verified_title, 'Mentor') as mentor_title,
           public.seats_taken(s.id) as enrolled,
           s.capacity, s.floor_learners,
           public.session_state(s.id) as state
      from public.sessions s
      join public.verticals v on v.key = s.vertical_key and v.enabled = true
      join public.profiles p on p.id = s.mentor_id
      left join public.mentor_profiles m on m.user_id = s.mentor_id
     where s.status in ('scheduled', 'confirmed', 'live', 'completed')
       -- ⚠️  149. THE ONE ADDED LINE. Granted to `anon`, so without it a
       --     private batch is one search away for anybody on the internet.
       and s.visibility = 'public'
       /**
        * ⚠️  THE TIME FILTER IS NOW CONDITIONAL, AND THE DEFAULT IS UNCHANGED.
        *
        *     With no states requested this is still "upcoming only" — the
        *     exact previous behaviour. Only a caller that explicitly asks
        *     for `in_progress` or `completed` receives anything that has
        *     started, because widening it by default would republish every
        *     past class into the public catalogue.
        */
       and (
         p_states is not null
         or s.scheduled_at > now()
       )
       and (p_states is null or public.session_state(s.id) = any(p_states))
       -- `cancelled` is never searchable, even if asked for by name: nobody
       -- browses for cancelled classes, and offering them advertises our
       -- own failures.
       and public.session_state(s.id) <> 'cancelled'
       and (p_vertical is null or s.vertical_key = p_vertical)
       and (p_language is null or s.language = p_language)
       and (p_free_only is not true or s.price_paise = 0)
       and (p_max_price_paise is null or s.price_paise <= p_max_price_paise)
       and (
         p_query is null or trim(p_query) = '' or
         s.title ilike '%' || trim(p_query) || '%' or
         coalesce(s.description, '') ilike '%' || trim(p_query) || '%' or
         -- 187. The partner, by name and by what they cleared. NAME ONLY —
         -- never email, phone or username: this is granted to `anon`, so
         -- anything matchable is an oracle an unauthenticated caller can probe.
         p.full_name ilike '%' || trim(p_query) || '%' or
         coalesce(m.verified_title, '') ilike '%' || trim(p_query) || '%' or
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
         + case when p_query is not null and trim(p_query) <> ''
                     and b.mentor_name ilike '%' || trim(p_query) || '%' then 3 else 0 end
         + case when b.enrolled >= b.floor_learners then 2 else 0 end
         + case when b.scheduled_at < now() + interval '7 days' then 1 else 0 end
         + case when p_language is not null and b.language = p_language then 1 else 0 end
         -- 193. An open class outranks one already under way: both are
         -- buyable, only one can be attended from the beginning.
         + case when b.state = 'open' then 1 else 0 end
         )::numeric,
         array_remove(array[
           case when p_query is not null and trim(p_query) <> ''
                     and b.title ilike '%' || trim(p_query) || '%'
                then 'matches your words in the title' end,
           case when p_query is not null and trim(p_query) <> ''
                     and b.mentor_name ilike '%' || trim(p_query) || '%'
                then 'taught by the person you searched for' end,
           case when p_query is not null and trim(p_query) <> ''
                     and b.mentor_name not ilike '%' || trim(p_query) || '%'
                     and b.mentor_title ilike '%' || trim(p_query) || '%'
                then 'taught by someone who cleared ' || b.mentor_title end,
           case when b.enrolled >= b.floor_learners
                then 'has enough learners to go ahead' end,
           case when b.scheduled_at < now() + interval '7 days'
                then 'starts within a week' end,
           case when p_language is not null and b.language = p_language
                then 'runs in the language you chose' end,
           case when b.state = 'in_progress'
                then 'already under way - you would join part-way' end
         ], null),
         b.state
    from base b
   -- ⚠️  `order by 14` is `score`. 149 ordered by 13, which is `meets_floor`
   --     — a boolean — so every ranking reason was computed and discarded.
   order by 14 desc, b.scheduled_at
   limit greatest(1, least(coalesce(p_limit, 40), 100));
$$;
