-- ═══════════════════════════════════════════════════════════════════════
--  230 — HYPER-PERSONAL RECOMMENDATIONS: ELIGIBILITY, TRUTHFUL REASONS,
--        FIELD COVERAGE AND TRUST. THE CLASSIC PATH IS NOT TOUCHED.
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's priority list after the 60-case evaluation
--  (reports/recommendation-eval-before/), fixed in the HYPER path only:
--
--   P0-1  eligibility — no finished classes or expired pools; sold-out
--         classes lose the "enough learners to run" bonus and leave the
--         automatic shelves; classes and pools the learner already holds a
--         seat in leave the automatic shelves; a person's OWN classes, pools
--         and partner card never appear in their learner recommendations.
--   P0-2  truthful reasons — "their verified profile matches your words"
--         only when a LIVE credential (226: revoked_at is null) carries the
--         words; "Matches your explicit timing words" only on a class that is
--         live or starts within 14 days.
--   P0-3  explore_outside_focus = false now does what its column comment
--         (117) promised: zero out-of-field items.
--   P1-4  field coverage — python, django, pandas, ml, node, aws, devops …
--   P1-5  trust — verified expertise outranks the bio and self-declared
--         topics; a partner rated below 3.0 by 3+ learners never leads.
--   P2    identical runs collapse; dismissing an off-field item lowers that
--         field; a "related next step" boost is not applied to beginners.
--
--  ⚠️  THE CLASSIC PATH MUST BE BYTE-IDENTICAL WITH THE FLAGS OFF (owner's
--      golden: tests/golden/search-discover.before-3oct.json). So:
--
--      · `recommend_learning_feed` (199, the base) is NOT redefined.
--      · `learning_domain_terms` gets NO new rows and `learning_domain_from_text`
--        is NOT redefined: the classic explore mix (171) and 227's
--        explore_classic classify with them, so a new term there would move
--        classic results. The new vocabulary lives in a function only the
--        hyper path reads (`hyper_learning_domain_terms`).
--      · The three shared entry points that have a classic behaviour —
--        `recommend_learning_feed_explore`, `recommended_mentors_for_learner`,
--        `mentor_opportunity_feed` — are CLONED from their live definitions
--        (pg_get_functiondef, not retyped) into `*_pre230`, and each original
--        becomes a dispatcher: hyper flag off → the clone, i.e. the exact old
--        code; on → the new hyper variant. The in-chain block at the end
--        asserts each clone's body equals what was live.
--      · `_hyper` and `_strict` return nothing unless the hyper flag is on, so
--        they are redefined in place.
--
--  ⚠️  THE PARTNER-SIDE FIXES (#14, #18) ARE GATED ON THE HYPER FLAG'S
--      `mentor` AUDIENCE. A cohort that only sets learner_enabled gets the
--      learner-side changes and an unchanged partner feed.
--
--  ⚠️  `language sql` WHEREVER POSSIBLE. A plpgsql statement is resolved only
--      when it runs, so a broken statement behind an `auth.uid()` branch
--      applies cleanly and fails in production (164, 065, 117, 060, 125). A
--      `language sql` body is parsed and resolved at creation. The only
--      plpgsql here are the three dispatchers, whose branches are a single
--      `select * from f(...)` each.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 0. What was live, captured before anything changes ──────────────────
create temp table m230_preserved (
  fn text primary key,
  live_sig text not null,
  clone_sig text not null,
  src text not null
);
insert into m230_preserved (fn, live_sig, clone_sig, src)
select x.fn, x.live_sig, x.clone_sig, p.prosrc
  from (values
    ('recommend_learning_feed_explore',
     'public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean)',
     'public.recommend_learning_feed_explore_pre230(text,text,text,integer,integer,boolean,boolean)'),
    ('recommended_mentors_for_learner',
     'public.recommended_mentors_for_learner(integer)',
     'public.recommended_mentors_for_learner_pre230(integer)'),
    ('mentor_opportunity_feed',
     'public.mentor_opportunity_feed(integer,integer)',
     'public.mentor_opportunity_feed_pre230(integer,integer)')
  ) as x(fn, live_sig, clone_sig)
  join pg_proc p on p.oid = x.live_sig::regprocedure;

create temp table m230_terms_before as
select count(*)::int n, coalesce(string_agg(term || '|' || domain_key || '|' || level || '|' || active, ',' order by term), '') digest
  from public.learning_domain_terms;

-- ── 1. Clone the classic entry points, exactly, under *_pre230 ──────────
do $$
declare r record; v_def text;
begin
  for r in select * from m230_preserved loop
    v_def := pg_get_functiondef(r.live_sig::regprocedure);
    v_def := replace(v_def, 'FUNCTION ' || r.fn || '(', 'FUNCTION ' || r.fn || '_pre230(');
    v_def := replace(v_def, 'FUNCTION public.' || r.fn || '(', 'FUNCTION public.' || r.fn || '_pre230(');
    if position(r.fn || '_pre230(' in v_def) = 0 then
      raise exception '230: could not rename the clone of %', r.fn;
    end if;
    execute v_def;
  end loop;
end $$;

revoke all on function public.recommend_learning_feed_explore_pre230(text,text,text,integer,integer,boolean,boolean) from public, anon, authenticated;
revoke all on function public.recommended_mentors_for_learner_pre230(integer) from public, anon, authenticated;
revoke all on function public.mentor_opportunity_feed_pre230(integer,integer) from public, anon, authenticated;
grant execute on function public.recommend_learning_feed_explore_pre230(text,text,text,integer,integer,boolean,boolean) to service_role;
grant execute on function public.recommended_mentors_for_learner_pre230(integer) to service_role;
grant execute on function public.mentor_opportunity_feed_pre230(integer,integer) to service_role;

-- ── 2. Vocabulary the hyper path adds (P1-4) ────────────────────────────
-- A function rather than rows in learning_domain_terms, for the reason in the
-- header. Exam terms are untouched on purpose: a generic tech word must never
-- out-length an exam name ("GATE CSE data structures" stays GATE), which is
-- also why "data structures" is NOT here.
create or replace function public.hyper_learning_domain_terms()
returns table(term text, domain_key text, level smallint)
language sql immutable set search_path = public as $$
  select v.term, v.domain_key, v.level::smallint from (values
    ('python', 'python_programming', 1),
    ('python programming', 'python_programming', 1),
    ('core python', 'python_programming', 1),
    ('python developer', 'python_programming', 2),
    ('python backend', 'python_programming', 2),
    ('django', 'python_programming', 2),
    ('flask', 'python_programming', 2),
    ('fastapi', 'python_programming', 2),
    ('pandas', 'data_analytics', 2),
    ('numpy', 'data_analytics', 2),
    ('data analysis', 'data_analytics', 2),
    ('product analyst', 'data_analytics', 2),
    ('product analytics', 'data_analytics', 2),
    ('business analyst', 'data_analytics', 2),
    ('business analytics', 'data_analytics', 2),
    ('data visualization', 'data_analytics', 2),
    ('data visualisation', 'data_analytics', 2),
    ('machine learning', 'data_analytics', 3),
    ('ml', 'data_analytics', 3),
    ('deep learning', 'data_analytics', 3),
    ('artificial intelligence', 'data_analytics', 3),
    ('node', 'software_development', 2),
    ('typescript', 'software_development', 2),
    ('html', 'software_development', 1),
    ('css', 'software_development', 1),
    ('web development', 'software_development', 2),
    ('angular', 'software_development', 2),
    ('vue', 'software_development', 2),
    ('dsa', 'software_development', 2),
    ('c++', 'software_development', 1),
    ('c programming', 'software_development', 1),
    ('android', 'software_development', 2),
    ('kotlin', 'software_development', 2),
    ('flutter', 'software_development', 2),
    ('cloud computing', 'cloud_devops', 1),
    ('linux', 'cloud_devops', 1),
    ('aws', 'cloud_devops', 2),
    ('azure', 'cloud_devops', 2),
    ('gcp', 'cloud_devops', 2),
    ('google cloud', 'cloud_devops', 2),
    ('devops', 'cloud_devops', 2),
    ('docker', 'cloud_devops', 2),
    ('kubernetes', 'cloud_devops', 3),
    ('terraform', 'cloud_devops', 3)
  ) as v(term, domain_key, level)
$$;

-- Lower-case, every run of characters outside [a-z0-9+#.] becomes one space.
-- Unlike learning_text_normalized (077) it does not truncate at 160 and it
-- splits hyphens, so "data-analytics" and a long subtitle both still match.
create or replace function public.hyper_text_normalized(p_text text)
returns text
language sql immutable as $$
  select trim(regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9+#.]+', ' ', 'g'))
$$;

-- The one field a text belongs to: the longest matching term wins, a classic
-- term wins a tie, then the higher level. Same contract as
-- learning_domain_from_text (098), over both vocabularies.
create or replace function public.learning_domain_from_text_hyper(p_text text)
returns table(domain_key text, level smallint)
language sql stable security definer set search_path = public as $$
  with n as (select ' ' || public.hyper_text_normalized(p_text) || ' ' txt),
  terms as (
    select t.term, t.domain_key, t.level, 0 src from public.learning_domain_terms t where t.active
    union all
    select h.term, h.domain_key, h.level, 1 src from public.hyper_learning_domain_terms() h
  )
  select t.domain_key, t.level
    from terms t cross join n
   where n.txt like '% ' || public.hyper_text_normalized(t.term) || ' %'
   order by length(t.term) desc, t.src, t.level desc, t.term
   limit 1
$$;

-- EVERY field a text evidences — for a partner's credentials, where
-- "Data Analyst (Python)" is evidence for both fields.
create or replace function public.learning_domains_in_text_hyper(p_text text)
returns table(domain_key text, level smallint)
language sql stable security definer set search_path = public as $$
  with n as (select ' ' || public.hyper_text_normalized(p_text) || ' ' txt),
  terms as (
    select t.term, t.domain_key, t.level from public.learning_domain_terms t where t.active
    union all
    select h.term, h.domain_key, h.level from public.hyper_learning_domain_terms() h
  )
  select t.domain_key, max(t.level)::smallint
    from terms t cross join n
   where n.txt like '% ' || public.hyper_text_normalized(t.term) || ' %'
   group by t.domain_key
$$;

-- An explicit level marker in a title, or null. Null is "not stated", which
-- the hyper level guard treats as fitting any level — a generic term such as
-- "python" must not hide an advanced class from an advanced learner, which is
-- what 098's term levels did (case #9 / #5 of the evaluation).
create or replace function public.hyper_content_level(p_title text)
returns smallint
language sql immutable as $$
  select (case
    when t ~ '\m(advanced|masterclass|expert|deep dive|senior)\M' then 3
    when t ~ '\m(intermediate)\M' then 2
    when t ~ '\m(beginner|beginners|basics|basic|foundation|foundations|fundamentals|introduction|intro|starter|101|from zero|absolute)\M' then 1
  end)::smallint
  from (select lower(coalesce(p_title, '')) t) x
$$;

-- ── 3. The learner's field and level, with the hyper vocabulary ─────────
-- Same precedence as strict_learning_context_for_user (105): profile focus,
-- then saved interests in priority order, then background/goal, then the most
-- recent classifiable live search. Written as one SQL statement so every
-- branch is resolved at creation.
create or replace function public.hyper_learning_context_for_user(p_user_id uuid)
returns table(domain_key text, level smallint, source text)
language sql stable security definer set search_path = public as $$
  with lp as (select l.* from public.learner_profiles l where l.user_id = p_user_id),
  cands as (
    select 1 prio, 0::bigint sub, d.domain_key, coalesce(lp.current_level, d.level, 1)::smallint lvl, 'profile_focus'::text src
      from lp cross join lateral public.learning_domain_from_text_hyper(
        replace(lp.primary_vertical_key, '_', ' ') || ' ' || coalesce(lp.area_of_study, '') || ' ' || coalesce(lp.goal, '')) d
     where lp.primary_vertical_key is not null
    union all
    select 2, row_number() over (order by li.priority, li.id), d.domain_key,
           coalesce((select l2.current_level from lp l2), d.level, 1)::smallint, 'saved_interest'
      from public.learner_interests li
      cross join lateral public.learning_domain_from_text_hyper(
        replace(coalesce(li.vertical_key, '') || ' ' || coalesce(li.sub_vertical, ''), '_', ' ')) d
     where li.user_id = p_user_id
    union all
    select 3, 0, d.domain_key, coalesce(lp.current_level, d.level, 1)::smallint, 'learner_profile'
      from lp cross join lateral public.learning_domain_from_text_hyper(coalesce(lp.background, '') || ' ' || coalesce(lp.goal, '')) d
    union all
    select 4, row_number() over (order by s.last_searched_at desc), d.domain_key, d.level, 'recent_search'
      from public.learner_search_signals s
      cross join lateral public.learning_domain_from_text_hyper(s.query_text || ' ' || coalesce(s.vertical_key, '')) d
     where s.user_id = p_user_id and s.expires_at > now()
  )
  select c.domain_key, c.lvl, c.src from cands c where p_user_id is not null order by c.prio, c.sub limit 1
$$;

-- Same field, or a curated transition (098/099) — and never backwards, never
-- more than one level ahead (100). Two differences, both deliberate:
--   · the "backwards" test uses only an EXPLICIT title marker, so a generic
--     term's level 1 no longer hides content from a level-2+ learner;
--   · the "too far ahead" test also uses the term level, so "full stack" (3)
--     still does not reach a level-1 beginner.
--   · p_explore_ok = false (the learner's opt-out) allows the same field only.
create or replace function public.hyper_transition_allowed(
  p_source_domain text, p_source_level smallint, p_target_domain text,
  p_target_marker smallint, p_target_term_level smallint, p_explore_ok boolean default true)
returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when p_source_domain is null or p_target_domain is null then false
    when p_target_marker is not null and p_target_marker < coalesce(p_source_level, 1) then false
    when coalesce(p_target_marker, p_target_term_level) > least(5, coalesce(p_source_level, 1) + 1) then false
    when p_source_domain = p_target_domain then true
    when coalesce(p_explore_ok, true) is false then false
    else exists (
      select 1 from public.learning_domain_transitions t
       where t.source_domain = p_source_domain and t.target_domain = p_target_domain and t.active
         and coalesce(p_source_level, 1) >= t.min_source_level
         and coalesce(p_target_marker, p_target_term_level, 1) <= t.max_target_level)
  end
$$;

-- A partner's fields from LIVE credentials only (226) — never the bio, never
-- self-declared topics (P1-5, #14/#16/#18).
create or replace function public.mentor_verified_domains(p_mentor uuid)
returns table(domain_key text, level smallint)
language sql stable security definer set search_path = public as $$
  select d.domain_key, max(d.level)::smallint
    from public.mentor_credentials mc
    cross join lateral public.learning_domains_in_text_hyper(replace(mc.domain, '_', ' ') || ' ' || mc.verified_title) d
   where mc.user_id = p_mentor and mc.revoked_at is null
   group by d.domain_key
$$;

-- ── 4. The hyper re-ranker (096), with the owner's fixes ────────────────
create or replace function public.recommend_learning_feed_hyper(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with enabled as (
   select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableHyperPersonalRecommendations'), false) ok
 ), me as (
   select auth.uid() uid,
          public.learning_text_normalized(p_query) qn,
          (select lp.current_level from public.learner_profiles lp where lp.user_id = auth.uid()) learner_level
 ), base as (
   -- 230: up to four pages of the base function's own order (one for an
   -- explicit query is rarely the limit; for an automatic shelf one page of
   -- 30, interleaved across kinds, held ~10 classes for the whole catalogue).
   select b.*
     from generate_series(0, case when coalesce(trim(p_query), '') = '' then 90 else 30 end, 30) as pg(page_offset)
     cross join lateral public.recommend_learning_feed(p_query, p_vertical, p_language, 30, pg.page_offset) b
    where exists (select 1 from enabled e where e.ok)
 ), tone as (
   select public.explicit_learning_tone(case when p_use_tone then p_query else null end) j
 ), affinity as (
   -- 230: matched as a phrase, so multi-word sources ("manual testing",
   -- "java developer") can fire; 096 split the query into single words.
   select e.target_term, e.weight, e.reason
     from public.learning_affinity_edges e cross join me m
    where e.active and m.qn <> ''
      and ' ' || public.hyper_text_normalized(m.qn) || ' ' like '% ' || public.hyper_text_normalized(e.source_term) || ' %'
 ), feedback as (
   select rf.entity_kind, rf.entity_id,
     max(case when rf.action = 'dismiss' then 1 else 0 end) dismissed,
     sum(case when rf.action in ('join', 'complete', 'save') then 1 else 0 end) positive
   from public.recommendation_feedback rf
   where p_use_behavior and rf.user_id = auth.uid() and rf.created_at > now() - interval '180 days'
   group by rf.entity_kind, rf.entity_id
 ), focus as (
   select c.domain_key from public.hyper_learning_context_for_user(auth.uid()) c limit 1
 ), dismissed as materialized (
   -- P2 (#6): what a dismissal says about OTHER items — the same class listed
   -- again, or, when the dismissed item is outside the learner's field, that
   -- field ("wrong subject" without asking for a reason).
   select public.learning_text_normalized(coalesce(s.title, cg.title, '')) norm_title,
          (select d.domain_key from public.learning_domain_from_text_hyper(
             coalesce(s.vertical_key, cg.vertical_key, mp.domain, '') || ' ' || coalesce(s.title, cg.title, mp.verified_title, '')) d) domain_key
     from feedback fb
     left join public.sessions s on fb.entity_kind = 'session' and s.id::text = fb.entity_id
     left join public.campaigns cg on fb.entity_kind = 'campaign' and cg.id::text = fb.entity_id
     left join public.mentor_profiles mp on fb.entity_kind = 'mentor' and mp.user_id::text = fb.entity_id
    where fb.dismissed = 1
 ), terms as materialized (
   -- learning_domain_from_text_hyper's vocabulary, normalised ONCE per call
   -- rather than once per candidate row (the per-row function call cost 230
   -- most of its latency). Same matching and the same tie-break as that function.
   select t.term, public.hyper_text_normalized(t.term) norm, t.domain_key, t.level, 0 src
     from public.learning_domain_terms t where t.active
   union all
   select h.term, public.hyper_text_normalized(h.term), h.domain_key, h.level, 1 src
     from public.hyper_learning_domain_terms() h
 ), base_n as materialized (
   -- Materialised so each row's text is normalised once: inlined, the planner
   -- re-ran the regex for every vocabulary term (measured: ~1 ms per row).
   select b.*,
          ' ' || public.hyper_text_normalized(
            coalesce(b.metadata ->> 'verticalKey', '') || ' ' || coalesce(b.metadata ->> 'domain', '') || ' ' ||
            coalesce(b.metadata ->> 'query', '') || ' ' || b.title || ' ' || coalesce(b.subtitle, '')) || ' ' norm_text
     from base b
 ), facts as materialized (
   -- Materialised: inlined, each later reference to s_seats re-ran its count.
   select b.*,
          s.status s_status, s.capacity s_capacity, s.scheduled_at s_at,
          case when s.id is not null then
            (select count(*) from public.session_participants sp where sp.session_id = s.id and sp.seat_status <> 'released') end s_seats,
          cg.status c_status, cg.mentor_id c_mentor,
          case b.kind when 'session' then s.mentor_id when 'mentor' then b.entity_id::uuid end partner_id,
          d.domain_key cand_domain, d.level domain_level,
          case when b.kind in ('session', 'campaign') then public.hyper_content_level(b.title) end content_level
     from base_n b
     left join public.sessions s on b.kind = 'session' and s.id::text = b.entity_id
     left join public.campaigns cg on b.kind = 'campaign' and cg.id::text = b.entity_id
     left join lateral (
       select tt.domain_key, tt.level from terms tt
        where b.norm_text like '% ' || tt.norm || ' %'
        order by length(tt.term) desc, tt.src, tt.level desc, tt.term
        limit 1) d on true
 ), enriched as (
   select f.*,
          coalesce(pp.full_name, '') p_name,
          (coalesce(pm.rating_count, 0) >= 3 and coalesce(pm.rating_avg, 5) < 3.0) low_rated,
          -- Credential facts only matter for a partner card.
          case when f.kind = 'mentor' then public.hyper_text_normalized((select string_agg(mc.domain || ' ' || mc.verified_title, ' ')
             from public.mentor_credentials mc where mc.user_id = f.partner_id and mc.revoked_at is null)) else '' end cred_text,
          (f.kind = 'mentor' and exists (select 1 from public.mentor_credentials mc
                   where mc.user_id = f.partner_id and mc.revoked_at is null)) has_cred,
          (f.kind = 'mentor' and exists (select 1 from public.mentor_credentials mc join public.verticals v on v.key = mc.domain and v.enabled
                   where mc.user_id = f.partner_id and mc.revoked_at is null)) has_enabled_cred,
          (f.kind = 'session' and f.s_capacity is not null and f.s_seats >= f.s_capacity) sold_out,
          (f.kind = 'session' and (f.s_status = 'live'
             or (f.s_status in ('scheduled', 'confirmed') and f.s_at < now() + interval '14 days'))) timing_ok
     from facts f
     left join public.mentor_profiles pm on pm.user_id = f.partner_id
     left join public.profiles pp on pp.id = f.partner_id
 ), judged as (
   select e.*,
          (e.kind = 'mentor' and 'their verified profile matches your words' = any(e.rank_reasons)) claims_verified_match,
          coalesce((select m.qn from me m) <> '' and e.cred_text like '%' || public.hyper_text_normalized((select m.qn from me m)) || '%', false) cred_match,
          coalesce((select m.qn from me m) <> '' and public.hyper_text_normalized(e.p_name) like '%' || public.hyper_text_normalized((select m.qn from me m)) || '%', false) name_match,
          (e.kind = 'mentor' and 'verified in the track you selected' = any(e.rank_reasons)
             and not exists (select 1 from public.mentor_credentials mc
                              where mc.user_id = e.partner_id and mc.revoked_at is null and mc.domain = p_vertical)) track_unverified,
          exists (select 1 from dismissed d
                   where (e.kind in ('session', 'campaign') and d.norm_title <> '' and d.norm_title = public.learning_text_normalized(e.title))
                      or (d.domain_key is not null and d.domain_key = e.cand_domain
                          and d.domain_key is distinct from (select fo.domain_key from focus fo))) like_dismissed,
          -- P2 (#8): a "related next step" is not a step for somebody at step
          -- one. The profile level belongs to the learner's FOCUS field, so it
          -- only applies to items in that field; a BPSC beginner searching
          -- "java" is not a Java beginner. Explicit "beginner" words apply to all.
          not (coalesce((select t.j ->> 'level' from tone t), '') = 'beginner'
               or (coalesce((select m.learner_level from me m), 0) = 1
                   and (select fo.domain_key from focus fo) is not null
                   and e.cand_domain is not distinct from (select fo.domain_key from focus fo))) next_step_ok
     from enriched e
 ), eligible as (
   select j.*, fb.positive
     from judged j
     left join feedback fb on fb.entity_kind = j.kind and fb.entity_id = j.entity_id
    where coalesce(fb.dismissed, 0) = 0
      -- P0-1: a finished class or an expired pool cannot be joined.
      and not (j.kind = 'session' and j.s_status = 'completed')
      and not (j.kind = 'campaign' and j.c_status = 'expired')
      -- P0-1: your own classes, pools and partner card are not recommendations for you.
      and not coalesce(auth.uid() is not null and (
            (j.kind = 'session' and j.partner_id = auth.uid())
         or (j.kind = 'campaign' and j.c_mentor = auth.uid())
         or (j.kind = 'mentor' and j.entity_id = auth.uid()::text)), false)
      -- A partner verified only in a dormant track is dormant-track supply.
      and not (j.kind = 'mentor' and j.has_cred and not j.has_enabled_cred)
 ), adjusted as (
   select el.*,
     el.score
       + case when el.next_step_ok
              then coalesce((select max(a.weight) from affinity a
                              where lower(el.title || ' ' || coalesce(el.subtitle, '')) like '%' || lower(a.target_term) || '%'), 0)
              else 0 end
       + case when el.timing_ok and (select t.j ->> 'urgency' from tone t) = 'time_sensitive' then 8 else 0 end
       + least(12, coalesce(el.positive, 0) * 3)
       -- P0-1: a sold-out class keeps no readiness bonus (the base's +8).
       - case when el.sold_out then 8 else 0 end
       -- P0-2 / P1-5: words found only in the bio or an unverified headline
       -- are not verified evidence — the base's +50 is taken back.
       - case when el.claims_verified_match and not el.cred_match and not el.name_match then 50 else 0 end
       - case when el.track_unverified then 25 else 0 end
       - case when el.like_dismissed then 25 else 0 end
     as adj_score
   from eligible el
 ), reasoned as (
   select a.*,
     array(select r.reason from unnest(a.rank_reasons) with ordinality as r(reason, ord)
            where not (r.reason = 'already has enough learners to run' and a.sold_out)
              and not (r.reason = 'their verified profile matches your words' and not a.cred_match)
              and not (r.reason = 'verified in the track you selected' and a.track_unverified)
            order by r.ord)
     || array_remove(array[
          case when a.claims_verified_match and not a.cred_match and a.name_match then 'matches the Learning Partner''s name' end,
          case when a.next_step_ok then
            (select 'Related next step: ' || af.reason from affinity af
              where lower(a.title || ' ' || coalesce(a.subtitle, '')) like '%' || lower(af.target_term) || '%'
              order by af.weight desc, af.target_term limit 1) end,
          -- P0-2: only on a class that is live or starts within 14 days.
          case when a.timing_ok and (select t.j ->> 'urgency' from tone t) = 'time_sensitive' then 'Matches your explicit timing words' end
        ], null) reasons_out
   from adjusted a
 ), windowed as (
   -- P2 (#47): the same class listed several times shows once.
   select r.*,
     case when r.kind = 'session'
          then row_number() over (partition by r.kind, r.partner_id, public.learning_text_normalized(r.title)
                                  order by r.adj_score desc, r.s_at, r.entity_id)
          else 1 end rn,
     case when r.kind = 'session'
          then (count(*) over (partition by r.kind, r.partner_id, public.learning_text_normalized(r.title)))::int - 1
          else 0 end more_dates
   from reasoned r
 )
 select w.kind, w.entity_id, w.title, w.subtitle, w.href, w.adj_score,
        w.reasons_out || case when w.more_dates = 1 then array['1 more upcoming date of this class']
                              when w.more_dates > 1 then array[w.more_dates::text || ' more upcoming dates of this class']
                              else '{}'::text[] end,
        w.metadata || jsonb_strip_nulls(jsonb_build_object(
          'learningDomain', w.cand_domain,
          'domainLevel', w.domain_level,
          'contentLevel', w.content_level,
          'seatsLeft', case when w.kind = 'session' then greatest(0, w.s_capacity - w.s_seats) end,
          'soldOut', case when w.sold_out then true end,
          'lowRated', case when w.low_rated then true end,
          'moreDates', nullif(w.more_dates, 0))),
        count(*) over ()
   from windowed w
  where w.rn = 1
  -- P1-5 (#22): a partner rated below 3.0 by 3+ learners is listed after every
  -- other result, so lexical relevance alone cannot make them #1.
  order by w.low_rated, w.adj_score desc, w.title, w.entity_id
  limit greatest(1, least(coalesce(p_limit, 12), 120)) offset greatest(0, coalesce(p_offset, 0));
$function$;

-- ── 5. Automatic shelves (099), with eligibility and the opt-out ────────
create or replace function public.recommend_learning_feed_strict(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with flag as (
  select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableStrictDomainRecommendations'), false) ok
 ), explicit_context as (
   select * from public.learning_domain_from_text_hyper(coalesce(p_query, '') || ' ' || replace(coalesce(p_vertical, ''), '_', ' ')) limit 1
 ), saved_context as (
   select * from public.hyper_learning_context_for_user(auth.uid()) limit 1
 ), ctx as (
   select ec.domain_key, ec.level, 'explicit_search'::text source from explicit_context ec
   union all
   select sc.domain_key, sc.level, sc.source from saved_context sc where not exists (select 1 from explicit_context)
   limit 1
 ), prefs as (
   -- P0-3: the learner's opt-out keeps the shelf inside their field — no
   -- curated cross-field transitions either.
   select coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok
 ), base as (
  select * from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior)
 ), classified as (
  select b.*,
         b.metadata ->> 'learningDomain' candidate_domain,
         nullif(b.metadata ->> 'contentLevel', '')::smallint candidate_marker,
         nullif(b.metadata ->> 'domainLevel', '')::smallint candidate_term_level,
         coalesce((b.metadata ->> 'lowRated')::boolean, false) low_rated,
         coalesce((b.metadata ->> 'soldOut')::boolean, false) sold_out
  from base b
 ), eligible as (
  select c.kind, c.entity_id, c.title, c.subtitle, c.href, c.score, c.low_rated,
         c.rank_reasons || array[
           case when c.candidate_domain = x.domain_key then
                  case when c.candidate_marker is null then 'Same learning field' else 'Same learning field · same or next level' end
                else coalesce((select t.reason from public.learning_domain_transitions t
                                where t.source_domain = x.domain_key and t.target_domain = c.candidate_domain and t.active limit 1), 'Curated next step') end
         ] rank_reasons,
         c.metadata || jsonb_strip_nulls(jsonb_build_object(
           'learningLevel', coalesce(c.candidate_marker, c.candidate_term_level), 'contextSource', x.source)) metadata
  from classified c cross join ctx x cross join flag f cross join prefs pr
  where f.ok
    and public.hyper_transition_allowed(x.domain_key, x.level, c.candidate_domain, c.candidate_marker, c.candidate_term_level, pr.explore_ok)
    -- P0-1: an automatic shelf lists only what the learner can still join.
    and not c.sold_out
    and not (c.kind = 'session' and exists (
          select 1 from public.session_participants sp
           where sp.session_id::text = c.entity_id and sp.user_id = auth.uid() and sp.seat_status <> 'released'))
    and not (c.kind = 'campaign' and exists (
          select 1 from public.campaign_members cm where cm.campaign_id::text = c.entity_id and cm.user_id = auth.uid()))
    and not (c.kind = 'campaign' and exists (
          select 1 from public.campaigns cg where cg.id::text = c.entity_id and cg.originator_id = auth.uid()))
 )
 select e.kind, e.entity_id, e.title, e.subtitle, e.href, e.score, e.rank_reasons, e.metadata, count(*) over ()
 from eligible e
 order by e.low_rated, e.score desc, e.title, e.entity_id
 limit greatest(1, least(coalesce(p_limit, 12), 30)) offset greatest(0, coalesce(p_offset, 0));
$function$;

-- ── 6. Explicit search, hyper path (171's hyper branches + P0-3) ────────
create or replace function public.recommend_learning_feed_explore_hyper(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with knobs as (
   select (select c.domain_key from public.hyper_learning_context_for_user(auth.uid()) c limit 1) domain_key,
          coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok,
          coalesce((select s.exploration_pct from public.search_exploration_settings s where s.id = 1), 20) pct,
          greatest(1, least(coalesce(p_limit, 12), 30)) lim,
          greatest(0, coalesce(p_offset, 0)) off
 ), pool as (
   select h.*,
          h.metadata ->> 'learningDomain' cand_domain,
          coalesce((h.metadata ->> 'lowRated')::boolean, false) low_rated
     from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior) h
 ), ranked as (
   select p.*,
          (p.cand_domain is not distinct from k.domain_key) in_field,
          row_number() over (order by p.low_rated, p.score desc, p.title, p.entity_id) overall_rank,
          row_number() over (partition by (p.cand_domain is not distinct from k.domain_key)
                             order by p.low_rated, p.score desc, p.title, p.entity_id) bucket_rank
     from pool p cross join knobs k
 ), positioned as (
   select r.*,
          case
            -- P0-3: opted out of exploring — the field only, nothing else.
            when k.domain_key is not null and not k.explore_ok then r.bucket_rank::numeric
            -- 117's proportional interleave.
            when k.domain_key is not null and k.pct > 0 and k.pct < 100 then
              case when r.in_field then r.bucket_rank::numeric / (100 - k.pct) else r.bucket_rank::numeric / k.pct end
            else r.overall_rank::numeric
          end pos
     from ranked r cross join knobs k
    where not (k.domain_key is not null and not k.explore_ok and not r.in_field)
 )
 select p.kind, p.entity_id, p.title, p.subtitle, p.href, p.score, p.rank_reasons, p.metadata, count(*) over ()
   from positioned p
  order by p.pos, p.low_rated, p.score desc, p.title, p.entity_id
  limit (select k.lim from knobs k) offset (select k.off from knobs k);
$function$;

-- ── 7. Partner strip for a learner, hyper path (106 + P1-5) ─────────────
create or replace function public.recommended_mentors_for_learner_hyper(p_limit integer default 6)
returns table(mentor_id uuid, mentor_name text, verified_title text, domain text, bio text, rating_avg numeric, rating_count integer,
              sessions_completed integer, learners_taught integer, match_score smallint, rank_reasons text[],
              credential_count integer, approved_link_count integer, endorsement_count integer)
language sql stable security definer set search_path to 'public'
as $function$
 with flag as (
   select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableTrustWeightedPartnerRanking'), false) ok,
          coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableStrictDomainRecommendations'), false) strict_on
 ), ctx as (
   select * from public.hyper_learning_context_for_user(auth.uid()) limit 1
 ), prefs as (
   select coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok
 ), candidates as (
   select m.user_id, p.full_name, m.verified_title, m.domain, m.bio, m.rating_avg, m.rating_count, m.sessions_completed,
          coalesce(m.learners_taught, 0) learners_taught,
          -- 226: a revoked credential is not counted as one.
          (select count(*)::int from public.mentor_credentials mc where mc.user_id = m.user_id and mc.revoked_at is null) credential_count,
          (select count(*)::int from public.mentor_profile_links ml where ml.user_id = m.user_id and ml.status = 'approved') approved_link_count,
          (select count(*)::int from public.mentor_skill_endorsements se where se.mentor_id = m.user_id and se.visible) endorsement_count,
          (coalesce(m.rating_count, 0) >= 3 and coalesce(m.rating_avg, 5) < 3.0) low_rated
     from public.mentor_profiles m
     join public.profiles p on p.id = m.user_id
    where m.verified_title is not null
      and m.user_id is distinct from auth.uid()
      and exists (select 1 from public.role_memberships r where r.user_id = m.user_id and r.role = 'mentor' and r.status = 'active')
      and not exists (select 1 from public.user_blocks b
                       where (b.blocker_id = auth.uid() and b.blocked_id = m.user_id) or (b.blocker_id = m.user_id and b.blocked_id = auth.uid()))
 ), eligible as (
   select c.*,
          exists (select 1 from public.mentor_verified_domains(c.user_id) vd where vd.domain_key = x.domain_key) same_field
     from candidates c cross join ctx x cross join flag f cross join prefs pr
    where f.ok and f.strict_on
      -- P1-5 (#16): classified by live credentials only — the bio and the
      -- self-declared topics no longer make anybody a match.
      and exists (select 1 from public.mentor_verified_domains(c.user_id) vd
                   where public.hyper_transition_allowed(x.domain_key, x.level, vd.domain_key, null::smallint, null::smallint, pr.explore_ok))
 ), scored as (
   select e.*,
     least(100,
       55
       + least(15, coalesce(e.sessions_completed, 0))
       + least(8, e.credential_count * 3)
       + least(5, e.approved_link_count * 2)
       + least(7, e.endorsement_count * 2)
       + case when coalesce(e.rating_count, 0) >= 3 then least(10, round(coalesce(e.rating_avg, 0) * 2)::int) else 0 end
     )::smallint as score
   from eligible e
 )
 select s.user_id, s.full_name, s.verified_title, s.domain, s.bio, s.rating_avg, s.rating_count, s.sessions_completed, s.learners_taught,
        s.score,
        array_remove(array[
          case when s.same_field then 'Verified in your current learning field' else 'Verified in a curated next-step field' end,
          case when s.credential_count > 0 then s.credential_count || ' reviewed domain credential' || case when s.credential_count = 1 then '' else 's' end end,
          case when s.endorsement_count > 0 then s.endorsement_count || ' attendance-backed skill endorsement' || case when s.endorsement_count = 1 then '' else 's' end end,
          case when s.approved_link_count > 0 then s.approved_link_count || ' reviewed professional profile link' || case when s.approved_link_count = 1 then '' else 's' end end,
          case when coalesce(s.sessions_completed, 0) > 0 then s.sessions_completed || ' completed class' || case when s.sessions_completed = 1 then '' else 'es' end end,
          case when coalesce(s.rating_count, 0) >= 3 then 'Learner rating ' || s.rating_avg::text || ' from ' || s.rating_count::text || ' reviews' end
        ], null)::text[],
        s.credential_count, s.approved_link_count, s.endorsement_count
   from scored s
  -- P1-5: low-rated partners are listed after the rest.
  order by s.low_rated, s.score desc, coalesce(s.rating_count, 0) desc, coalesce(s.sessions_completed, 0) desc, s.full_name
  limit greatest(1, least(coalesce(p_limit, 6), 12));
$function$;

-- ── 8. Partner opportunity feed, hyper path (151 + #14/#18) ─────────────
-- 151's body with two changes: the partner's fields come from LIVE
-- credentials (mentor_verified_domains) instead of mentor_domain_evidence,
-- which also counted self-declared topics and revoked credentials; and pools
-- and learner needs are classified with the hyper vocabulary.
create or replace function public.mentor_opportunity_feed_hyper(p_limit integer default 20, p_offset integer default 0)
returns table(kind text, entity_id text, title text, subtitle text, href text, match_score smallint, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with me as (
   select auth.uid() uid,
    coalesce((select f.enabled from public.feature_flags_for_current_user('mentor') f where f.key = 'enablePersonalizedPartnerHome'), false) home_on,
    coalesce((select f.enabled from public.feature_flags_for_current_user('mentor') f where f.key = 'enablePartnerLearnerDiscovery'), false) learner_on,
    coalesce((select f.enabled from public.feature_flags_for_current_user('mentor') f where f.key = 'enableProfileMatchScores'), false) score_on
 ), domains as (select * from public.mentor_verified_domains((select m.uid from me m))),
 campaigns as (
  select 'campaign'::text kind, c.id::text entity_id, c.title,
    (select count(*)::text from public.campaign_members cm where cm.campaign_id = c.id) || ' learners gathering' subtitle,
    '/campaigns/' || c.id::text href,
    least(100, 55 + least(25, (select count(*)::int * 5 from public.campaign_members cm where cm.campaign_id = c.id))
      + case when c.status = 'open_to_mentors' then 15 else 5 end)::smallint score,
    array_remove(array['matches your verified field', case when c.status = 'open_to_mentors' then 'the group is ready for a Learning Partner' end], null) reasons,
    jsonb_build_object('verticalKey', c.vertical_key, 'status', c.status,
      'learnerCount', (select count(*) from public.campaign_members cm where cm.campaign_id = c.id)) metadata
  from public.campaigns c cross join me
  cross join lateral public.learning_domain_from_text_hyper(c.vertical_key || ' ' || c.title || ' ' || coalesce(c.description, '')) d
  where me.home_on and c.status in ('gathering_learners', 'open_to_mentors') and c.expires_at > now() and c.visibility = 'public'
    and exists (select 1 from domains md where md.domain_key = d.domain_key)
 ), learners as (
  select 'learner'::text kind, s.id::text entity_id,
    coalesce(case when cp.public_enabled and p.username is not null then p.full_name end, 'Opted-in learner') title,
    left(s.query_text, 120) subtitle,
    case when cp.public_enabled and p.username is not null then '/learners/' || p.username else '/mentor/demand' end href,
    least(100, 60 + case when s.last_searched_at > now() - interval '7 days' then 20 else 8 end
      + case when pref.allow_session_invites then 10 else 0 end)::smallint score,
    array_remove(array['their current need matches your verified field',
      case when s.last_searched_at > now() - interval '7 days' then 'recent learning intent' end,
      case when pref.allow_session_invites then 'open to relevant class invitations' end], null) reasons,
    jsonb_build_object('searchSignalId', s.id,
      'activityBand', case when pref.show_activity_band then public.learner_activity_band(s.user_id) else null end,
      'allowInvites', pref.allow_session_invites, 'query', s.query_text, 'verticalKey', s.vertical_key,
      'publicUsername', case when cp.public_enabled then p.username else null end) metadata
  from public.learner_search_signals s
  join public.learner_partner_discovery_preferences pref on pref.user_id = s.user_id and pref.discoverable_to_partners
  join public.profiles p on p.id = s.user_id
  left join public.learner_credential_profiles cp on cp.user_id = s.user_id
  cross join me
  cross join lateral public.learning_domain_from_text_hyper(coalesce(s.vertical_key, '') || ' ' || s.query_text) d
  where me.home_on and me.learner_on and s.expires_at > now() and s.user_id <> me.uid
    and exists (select 1 from domains md where md.domain_key = d.domain_key)
    and not exists (select 1 from public.user_blocks b
                     where (b.blocker_id = me.uid and b.blocked_id = s.user_id) or (b.blocker_id = s.user_id and b.blocked_id = me.uid))
 ), all_rows as (
   select * from campaigns union all select * from learners
 ), ranked as (
   select a.*, count(*) over () total from all_rows a
 )
 select r.kind, r.entity_id, r.title, r.subtitle, r.href, r.score, r.reasons, r.metadata, r.total
   from ranked r
  order by r.score desc, r.title, r.entity_id
  limit greatest(1, least(coalesce(p_limit, 20), 50)) offset greatest(0, coalesce(p_offset, 0));
$function$;

-- ── 9. The dispatchers. Flag off → the clone, i.e. the exact old code ───
create or replace function public.recommend_learning_feed_explore(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  -- Resolved exactly as 171 resolved it: the learner audience of the admin flag.
  if coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f
                where f.key = 'enableHyperPersonalRecommendations'), false) then
    return query select * from public.recommend_learning_feed_explore_hyper(
      p_query, p_vertical, p_language, p_limit, p_offset, p_use_tone, p_use_behavior);
  else
    return query select * from public.recommend_learning_feed_explore_pre230(
      p_query, p_vertical, p_language, p_limit, p_offset, p_use_tone, p_use_behavior);
  end if;
end;
$function$;

create or replace function public.recommended_mentors_for_learner(p_limit integer default 6)
returns table(mentor_id uuid, mentor_name text, verified_title text, domain text, bio text, rating_avg numeric, rating_count integer,
              sessions_completed integer, learners_taught integer, match_score smallint, rank_reasons text[],
              credential_count integer, approved_link_count integer, endorsement_count integer)
language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  if coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f
                where f.key = 'enableHyperPersonalRecommendations'), false) then
    return query select * from public.recommended_mentors_for_learner_hyper(p_limit);
  else
    return query select * from public.recommended_mentors_for_learner_pre230(p_limit);
  end if;
end;
$function$;

create or replace function public.mentor_opportunity_feed(p_limit integer default 20, p_offset integer default 0)
returns table(kind text, entity_id text, title text, subtitle text, href text, match_score smallint, rank_reasons text[], metadata jsonb, total_count bigint)
language plpgsql stable security definer set search_path to 'public'
as $function$
begin
  -- The PARTNER audience of the admin flag: the learner-side cohort switch
  -- alone does not change what partners are offered.
  if coalesce((select f.enabled from public.feature_flags_for_current_user('mentor') f
                where f.key = 'enableHyperPersonalRecommendations'), false) then
    return query select * from public.mentor_opportunity_feed_hyper(p_limit, p_offset);
  else
    return query select * from public.mentor_opportunity_feed_pre230(p_limit, p_offset);
  end if;
end;
$function$;

-- ── 10. Grants: the new helpers are internal ────────────────────────────
-- `revoke … from public` alone does not remove Supabase's default grants to
-- anon/authenticated (225), so each role is named.
revoke all on function public.hyper_learning_domain_terms() from public, anon, authenticated;
revoke all on function public.hyper_text_normalized(text) from public, anon, authenticated;
revoke all on function public.learning_domain_from_text_hyper(text) from public, anon, authenticated;
revoke all on function public.learning_domains_in_text_hyper(text) from public, anon, authenticated;
revoke all on function public.hyper_content_level(text) from public, anon, authenticated;
revoke all on function public.hyper_learning_context_for_user(uuid) from public, anon, authenticated;
revoke all on function public.hyper_transition_allowed(text, smallint, text, smallint, smallint, boolean) from public, anon, authenticated;
revoke all on function public.mentor_verified_domains(uuid) from public, anon, authenticated;
revoke all on function public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean) from public, anon, authenticated;
revoke all on function public.recommended_mentors_for_learner_hyper(integer) from public, anon, authenticated;
revoke all on function public.mentor_opportunity_feed_hyper(integer,integer) from public, anon, authenticated;
grant execute on function public.hyper_learning_domain_terms() to service_role;
grant execute on function public.hyper_text_normalized(text) to service_role;
grant execute on function public.learning_domain_from_text_hyper(text) to service_role;
grant execute on function public.learning_domains_in_text_hyper(text) to service_role;
grant execute on function public.hyper_content_level(text) to service_role;
grant execute on function public.hyper_learning_context_for_user(uuid) to service_role;
grant execute on function public.hyper_transition_allowed(text, smallint, text, smallint, smallint, boolean) to service_role;
grant execute on function public.mentor_verified_domains(uuid) to service_role;
grant execute on function public.recommend_learning_feed_explore_hyper(text,text,text,integer,integer,boolean,boolean) to service_role;
grant execute on function public.recommended_mentors_for_learner_hyper(integer) to service_role;
grant execute on function public.mentor_opportunity_feed_hyper(integer,integer) to service_role;

-- ── 11. In-chain assertions: applying proves nothing about a body ───────
do $$
declare
  r record;
  v_src text;
  v_a jsonb;
  v_b jsonb;
  v_q text;
  v_terms record;
begin
  -- (a) Each clone is the live code, byte for byte.
  for r in select * from m230_preserved loop
    select p.prosrc into v_src from pg_proc p where p.oid = r.clone_sig::regprocedure;
    if v_src is distinct from r.src then
      raise exception '230: the clone of % differs from the definition that was live', r.fn;
    end if;
    -- (b) …and the entry point now dispatches on the hyper flag to that clone.
    select p.prosrc into v_src from pg_proc p where p.oid = r.live_sig::regprocedure;
    if position('enableHyperPersonalRecommendations' in v_src) = 0 or position(r.fn || '_pre230(' in v_src) = 0 then
      raise exception '230: % does not dispatch to its clone on the hyper flag', r.fn;
    end if;
  end loop;

  -- (c) With the flag off — as shipped, and nobody is signed in here — the
  --     entry points return exactly what the clones return.
  foreach v_q in array array['', 'bpsc', 'python', 'interview'] loop
    select coalesce(jsonb_agg(to_jsonb(x) order by x.n), '[]'::jsonb) into v_a
      from public.recommend_learning_feed_explore(v_q, null, null, 10, 0, false, false) with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n);
    select coalesce(jsonb_agg(to_jsonb(x) order by x.n), '[]'::jsonb) into v_b
      from public.recommend_learning_feed_explore_pre230(v_q, null, null, 10, 0, false, false) with ordinality as x(kind, entity_id, title, subtitle, href, score, rank_reasons, metadata, total_count, n);
    if v_a is distinct from v_b then
      raise exception '230: explore with the flag off differs from its clone for query "%"', v_q;
    end if;
  end loop;
  if (select count(*) from public.recommended_mentors_for_learner(6)) <> (select count(*) from public.recommended_mentors_for_learner_pre230(6))
     or (select count(*) from public.mentor_opportunity_feed(10, 0)) <> (select count(*) from public.mentor_opportunity_feed_pre230(10, 0)) then
    raise exception '230: a partner entry point with the flag off differs from its clone';
  end if;

  -- (d) The classic vocabulary is exactly what it was.
  select count(*)::int n, coalesce(string_agg(term || '|' || domain_key || '|' || level || '|' || active, ',' order by term), '') digest
    into v_terms from public.learning_domain_terms;
  if v_terms.n is distinct from (select b.n from m230_terms_before b)
     or v_terms.digest is distinct from (select b.digest from m230_terms_before b) then
    raise exception '230: learning_domain_terms changed - the classic explore mix would move';
  end if;

  -- (e) The hyper vocabulary and level markers do what they say.
  if not exists (select 1 from public.learning_domain_terms where active and public.hyper_text_normalized(term) = 'python') then
    if (select d.domain_key from public.learning_domain_from_text_hyper('Python Django developer') d) is distinct from 'python_programming' then
      raise exception '230: the hyper classifier does not place python';
    end if;
  end if;
  if public.hyper_content_level('Advanced SQL Case Interviews') is distinct from 3
     or public.hyper_content_level('Intermediate SQL') is distinct from 2
     or public.hyper_content_level('SQL Basics for Beginners') is distinct from 1
     or public.hyper_content_level('SQL for analysts') is not null then
    raise exception '230: hyper_content_level markers are wrong';
  end if;
  if public.hyper_transition_allowed('data_analytics', 1::smallint, 'data_analytics', 3::smallint, null::smallint, true)
     or not public.hyper_transition_allowed('data_analytics', 3::smallint, 'data_analytics', null::smallint, 1::smallint, true)
     or public.hyper_transition_allowed('competitive_gate', 1::smallint, 'competitive_ssc', null::smallint, 1::smallint, false) then
    raise exception '230: hyper_transition_allowed level/opt-out rules are wrong';
  end if;

  -- (f) Every new function runs (signed out, so the hyper flag is off and the
  --     feeds return nothing — but each body executes).
  perform * from public.recommend_learning_feed_hyper('python interview', null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_strict(null, null, null, 10, 0, true, true);
  perform * from public.recommend_learning_feed_explore_hyper('python', null, null, 10, 0, true, true);
  perform * from public.recommended_mentors_for_learner_hyper(6);
  perform * from public.mentor_opportunity_feed_hyper(10, 0);
  perform * from public.hyper_learning_context_for_user(null);
  perform * from public.hyper_learning_context_for_user('00000000-0000-0000-0000-000000000000'::uuid);
  perform * from public.mentor_verified_domains('00000000-0000-0000-0000-000000000000'::uuid);
  perform * from public.learning_domains_in_text_hyper('Data Analyst (Python)');
exception when others then
  raise exception '230 in-chain check failed: % (%)', sqlerrm, sqlstate;
end $$;

drop table m230_preserved;
drop table m230_terms_before;
