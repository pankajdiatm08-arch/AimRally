-- ═══════════════════════════════════════════════════════════════════════
--  249 — A STATED CONSTRAINT IS ITS OWN SWITCH, A BUDGET IS A CEILING,
--        AND EXPLORATION IS CAPPED
-- ═══════════════════════════════════════════════════════════════════════
--  Three findings of the 7 Oct external review, one migration because all
--  three change what the same two outer rankers return.
--
--  ⚠️  1. F-08 — EXPLICIT CONSTRAINTS WERE GATED BY THE TONE FLAG.
--
--      239 applied a typed budget, day, daypart, time horizon, level and
--      language only `when p_use_tone`, i.e. under
--      `enableRecommendationIntentTone`. That flag is "soft wording hints",
--      and the intended cohort runs it OFF — so "python under ₹500 on a
--      weekend evening" silently ignored all three words. Turning tone off
--      changed 23 of 59 rankings in the reviewer's run.
--
--      Now `enableRecommendationExplicitConstraints` decides, read inside
--      r3 exactly as r3 already reads the hyper flag — so no signature in
--      the chain changes and no overload is created. `p_use_tone` keeps its
--      one remaining job: 231's soft tone words.
--
--  ⚠️  2. F-07/#65 — A TYPED BUDGET WAS A PREFERENCE, NOT A CEILING.
--
--      239 filtered over-budget items only when five fitted, and otherwise
--      ranked them -60 — so "python under 50" listed ₹399, ₹449 and ₹2,499
--      in the main results. Owner decision (7 Oct): hard limit + separate
--      section. Over-budget items never appear in the main results; up to
--      three costing at most 1.5× the budget are returned beside page 1,
--      tagged `section = 'above_budget'` ("Just above your budget"), and
--      anything dearer is dropped.
--
--  ⚠️  3. F-07/#26 — "20% EXPLORATION" WAS AN INTERLEAVE, NOT A CAP.
--
--      117/231 spaced out-of-field items every fifth position, which holds
--      only while the in-field list is long. With one in-field match the
--      rest of the page was other fields: seven of the top ten. Owner
--      decision (7 Oct): strict cap + labelled extras. At most
--      `exploration_pct` of the MAIN results come from outside the field,
--      in every prefix of the list — so a sparse field shows FEWER main
--      results rather than padding with other fields — and the next
--      out-of-field items are returned beside page 1 as
--      `section = 'also_worth_a_look'`. The automatic shelf (`_strict`)
--      follows the same rule, so Discover and search cannot disagree.
--
--  Section rows are never counted in `total_count` and appear only beside
--  the first page; the app splits them out of `items`, so no surface that
--  has not been taught to label them can show them unlabelled.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. The switch, shipped OFF ───────────────────────────────────────────
-- rollout 'none' (125/178: `enabled` is derived from rollout), audiences
-- explicit, and a child of the hyper flag so it can never act without it.
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableRecommendationExplicitConstraints',
  'Honour a stated budget, time, level and language',
  'Rank by what a learner types: a budget ("under ₹500"), days ("weekend"), a time of day ("evening"), a horizon ("within 7 days"), a level ("beginner") or a language ("in Hindi"). A typed budget is a hard ceiling: dearer items leave the main results, and up to three costing at most 1.5 times the budget are shown apart as "Just above your budget". Separate from Explicit intent hints, which only adds soft wording. Needs Quiet hyper-personal recommendations on.',
  'growth', 'medium', 'beta',
  'none', false, false, false,
  true, true, 'enableHyperPersonalRecommendations'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  parent_key = excluded.parent_key,
  is_connected = excluded.is_connected;

-- The tone flag's own description promised budget/level handling it no
-- longer does; say what it does now.
update public.feature_flags
   set description = 'Soft ranking hints from explicit words such as "urgent" or "beginner", with the hint shown. Never infers protected traits or mental state. A stated budget, time, level or language is handled by "Honour a stated budget, time, level and language", not by this flag.'
 where key = 'enableRecommendationIntentTone';

-- ── 2. r3: the constraints read their own flag; a budget is a ceiling ─────
do $$
declare
  v_sig regprocedure := 'public.recommend_learning_feed_hyper_r3(text,text,text,integer,integer,boolean,boolean)'::regprocedure;
  v_src text;
  v_def text;
  v_new text;
  v_edits text[][];
  i int;
  on_ constant text := 'not (select cf.ok from constraints_flag cf) or';
begin
  v_edits := array[
    -- (a) the switch, read where r3 already reads the hyper flag
    array[' ), me as (',
          ' ), constraints_flag as ('
          || E'\n   -- 249 (F-08): stated constraints have their own switch, not the tone flag'
          || E'\n   select coalesce((select f.enabled from public.feature_flags_for_current_user(''learner'') f where f.key = ''enableRecommendationExplicitConstraints''), false) ok'
          || E'\n ), me as ('],
    -- (b) the five constraint adjustments
    array['-- typed constraints (#1, #11, #12, #30) — explicit words only, intent-tone flag',
          '-- typed constraints (#1, #11, #12, #30) — explicit words only, their own flag (249)'],
    array['case when not p_use_tone or iv.budget_paise is null or k.price is null then 0',
          'case when ' || on_ || ' iv.budget_paise is null or k.price is null then 0'],
    array['-- a stated budget is all but a hard limit: what exceeds it sinks below what fits',
          '-- 249: a stated budget is a ceiling; what exceeds it leaves the main results (final filter)'],
    array['case when not p_use_tone or k.kind <> ''session'' or k.s_at is null or (iv.days is null and iv.daypart is null) then 0',
          'case when ' || on_ || ' k.kind <> ''session'' or k.s_at is null or (iv.days is null and iv.daypart is null) then 0'],
    array['case when not p_use_tone or iv.within_days is null',
          'case when ' || on_ || ' iv.within_days is null'],
    array['case when not p_use_tone or iv.lvl is null',
          'case when ' || on_ || ' iv.lvl is null'],
    array['case when not p_use_tone or iv.lang is null',
          'case when ' || on_ || ' iv.lang is null'],
    -- (c) the reason an above-budget item carries says by how much
    array['case when a.budget_adj > 0 then ''within the ₹'' || ((select v.budget_paise from iv v) / 100)::text || '' you mentioned'' end,',
          'case when a.budget_adj > 0 then ''within the ₹'' || ((select v.budget_paise from iv v) / 100)::text || '' you mentioned'' end,'
          || E'\n          case when a.budget_adj < 0 then ''₹'' || ceil((a.price - (select v.budget_paise from iv v))::numeric / 100)::text'
          || E'\n                                        || '' above the ₹'' || ((select v.budget_paise from iv v) / 100)::text || '' you mentioned'' end,'],
    -- (d) the section tag the outer rankers split on
    array['''budgetPaise'', (select v.budget_paise from iv v),',
          '''budgetPaise'', (select v.budget_paise from iv v),'
          || E'\n          ''section'', case when w.over_budget then ''above_budget'' end,'],
    -- (e) the ceiling: nothing over budget is a main result; beyond 1.5× it is not shown at all
    array['and not (w.over_budget and w.within_budget_n >= 5)',
          '-- 249 (#65): over budget is never a main result (the outer rankers set it apart);'
          || E'\n    -- more than 1.5 times the budget is not "just above" it, and is not returned'
          || E'\n    and not (w.over_budget and w.price * 2 > (select v.budget_paise from iv v) * 3)']
  ];

  select p.prosrc into v_src from pg_proc p where p.oid = v_sig;
  v_new := v_src;
  for i in 1 .. array_length(v_edits, 1) loop
    if (length(v_new) - length(replace(v_new, v_edits[i][1], ''))) / length(v_edits[i][1]) <> 1 then
      raise exception '249: anchor % does not occur exactly once in recommend_learning_feed_hyper_r3: %', i, v_edits[i][1];
    end if;
    v_new := replace(v_new, v_edits[i][1], v_edits[i][2]);
  end loop;

  v_def := pg_get_functiondef(v_sig);
  for i in 1 .. array_length(v_edits, 1) loop
    v_def := replace(v_def, v_edits[i][1], v_edits[i][2]);
  end loop;
  execute v_def;

  if (select p.prosrc from pg_proc p where p.oid = v_sig) is distinct from v_new then
    raise exception '249: recommend_learning_feed_hyper_r3 is not exactly the old body plus the 249 edits';
  end if;
  if position('not p_use_tone or' in v_new) > 0 then
    raise exception '249: a constraint is still gated by the tone flag';
  end if;
end $$;

-- ── 3. Search: the cap, and the two sections ─────────────────────────────
-- Restated whole: the body is short, and an anchored edit of a rewrite this
-- size would be harder to read than the function. Same signature, so the
-- grants and the 239 re-point (it already calls _r3) carry over.
create or replace function public.recommend_learning_feed_explore_hyper(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with focus as (
   select c.domain_key from public.hyper_learning_context_for_user(auth.uid()) c limit 1
 ), qfield as (
   select d.domain_key from public.hyper_query_plan(p_query) qp cross join lateral public.learning_domain_from_text_hyper(qp.cq) d
 ), knobs as (
   select coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok,
          coalesce((select s.exploration_pct from public.search_exploration_settings s where s.id = 1), 20) pct,
          greatest(1, least(coalesce(p_limit, 12), 30)) lim,
          greatest(0, coalesce(p_offset, 0)) off
 ), field as (
   -- 231 (#58): an explicit query that names a field outranks the profile —
   -- unless the learner asked to stay inside their own field (P0-3). With no
   -- focus at all, the search stays the plain passthrough it was.
   select case when (select f.domain_key from focus f) is null then null
               when k.explore_ok and (select q.domain_key from qfield q) is not null then (select q.domain_key from qfield q)
               else (select f.domain_key from focus f) end domain_key,
          k.explore_ok, k.pct, k.lim, k.off
     from knobs k
 ), pool as (
   select h.*,
          h.metadata ->> 'learningDomain' cand_domain,
          coalesce((h.metadata ->> 'lowRated')::boolean, false) low_rated,
          h.metadata ->> 'section' sec,
          nullif(h.metadata ->> 'pricePaise', '')::numeric price
     from public.recommend_learning_feed_hyper_r3(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior) h
 ), ranked as (
   -- With no field there is nothing to explore OUT of: every item counts as in.
   select p.*,
          (k.domain_key is null or p.cand_domain is not distinct from k.domain_key) in_field,
          row_number() over (partition by p.sec is null order by p.low_rated, p.score desc, p.title, p.entity_id) overall_rank,
          row_number() over (partition by p.sec is null, (k.domain_key is null or p.cand_domain is not distinct from k.domain_key)
                             order by p.low_rated, p.score desc, p.title, p.entity_id) bucket_rank
     from pool p cross join field k
    where not (k.domain_key is not null and not k.explore_ok and p.cand_domain is distinct from k.domain_key)
 ), sized as (
   select r.*, count(*) filter (where r.sec is null and r.in_field) over () n_in
     from ranked r
 ), placed as (
   -- 249 (#26): out-of-field items allowed in the MAIN list, so that they are
   -- at most pct% of it. pct 0 means none; 100 means no cap.
   select s.*,
          case when s.in_field or k.pct >= 100 then null::bigint
               when k.pct <= 0 then 0::bigint
               else floor(s.n_in * k.pct::numeric / (100 - k.pct))::bigint end oof_allowed,
          -- 117's spacing, kept, so the cap holds in every prefix and not only in total
          case when k.domain_key is not null and k.pct > 0 and k.pct < 100
               then s.bucket_rank::numeric / case when s.in_field then 100 - k.pct else k.pct end
               else s.overall_rank::numeric end pos
     from sized s cross join field k
 ), main as (
   select pl.*, count(*) over () n_main,
          -- a tie goes to the in-field item, or a prefix could exceed the cap
          row_number() over (order by pl.pos, (not pl.in_field), pl.low_rated, pl.score desc, pl.title, pl.entity_id) ord
     from placed pl
    where pl.sec is null and (pl.oof_allowed is null or pl.bucket_rank <= pl.oof_allowed)
 ), main_page as (
   select m.* from main m cross join field k where m.ord > k.off and m.ord <= k.off + k.lim
 ), explore_extra as (
   -- "Also worth a look": the next out-of-field items, beside page 1 only.
   -- At least three; more when the field is sparse, up to a page.
   select pl.*, row_number() over (order by pl.bucket_rank) xord
     from placed pl cross join field k
    where k.off = 0 and k.pct > 0 and pl.sec is null and not pl.low_rated
      and pl.oof_allowed is not null and pl.bucket_rank > pl.oof_allowed
 ), budget_extra as (
   -- "Just above your budget": in the field, cheapest first, three at most.
   select pl.*, row_number() over (order by pl.price nulls last, pl.score desc, pl.entity_id) xord
     from placed pl cross join field k
    where k.off = 0 and pl.sec = 'above_budget' and pl.in_field and not pl.low_rated
 )
 select x.kind, x.entity_id, x.title, x.subtitle, x.href, x.score, x.rank_reasons, x.metadata, x.total_count
   from (
     select mp.kind, mp.entity_id, mp.title, mp.subtitle, mp.href, mp.score, mp.rank_reasons, mp.metadata,
            mp.n_main total_count, 0 grp, mp.ord
       from main_page mp
     union all
     select e.kind, e.entity_id, e.title, e.subtitle, e.href, e.score, e.rank_reasons,
            e.metadata || jsonb_build_object('section', 'also_worth_a_look'),
            (select count(*) from main), 1, e.xord
       from explore_extra e cross join field k
      where e.xord <= greatest(3, k.lim - (select count(*) from main_page))
     union all
     select b.kind, b.entity_id, b.title, b.subtitle, b.href, b.score, b.rank_reasons, b.metadata,
            (select count(*) from main), 2, b.xord
       from budget_extra b
      where b.xord <= 3
   ) x
  order by x.grp, x.ord;
$function$;

-- ── 4. The automatic shelf: the same cap, the same section ───────────────
-- Restated whole from its live body (231 + 239's "best group in the first
-- four"). The group promoted into the first four is now the best IN-FIELD
-- group, which is what 239's comment always said it was.
create or replace function public.recommend_learning_feed_strict(
  p_query text default null::text, p_vertical text default null::text, p_language text default null::text,
  p_limit integer default 12, p_offset integer default 0, p_use_tone boolean default false, p_use_behavior boolean default false)
returns table(kind text, entity_id text, title text, subtitle text, href text, score numeric, rank_reasons text[], metadata jsonb, total_count bigint)
language sql stable security definer set search_path to 'public'
as $function$
 with flag as (
  select coalesce((select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableStrictDomainRecommendations'), false) ok
 ), explicit_text as (
   select coalesce(p_query, '') || ' ' || replace(coalesce(p_vertical, ''), '_', ' ') txt
 ), explicit_context as (
   select d.domain_key, d.level,
          coalesce((select array_agg(distinct t.norm) from explicit_text et2 cross join lateral public.hyper_terms_in_text(et2.txt) t
                     where t.domain_key = d.domain_key), '{}'::text[]) terms
     from explicit_text et cross join lateral public.learning_domain_from_text_hyper(et.txt) d
    limit 1
 ), saved_context as (
   select f.domain_key, f.level, f.source, f.terms from public.hyper_learning_focus(auth.uid()) f limit 1
 ), ctx as (
   select ec.domain_key, ec.level, 'explicit_search'::text source, ec.terms from explicit_context ec
   union all
   select sc.domain_key, sc.level, sc.source, sc.terms from saved_context sc where not exists (select 1 from explicit_context)
   limit 1
 ), prefs as (
   select coalesce((select rp.explore_outside_focus from public.recommendation_preferences rp where rp.user_id = auth.uid()), true) explore_ok
 ), knobs as (
   select coalesce((select s.exploration_pct from public.search_exploration_settings s where s.id = 1), 20) pct,
          greatest(1, least(coalesce(p_limit, 12), 30)) lim,
          greatest(0, coalesce(p_offset, 0)) off
 ), base as (
  select * from public.recommend_learning_feed_hyper_r3(p_query, p_vertical, p_language, 120, 0, p_use_tone, p_use_behavior)
 ), classified as (
  select b.*,
         b.metadata ->> 'learningDomain' candidate_domain,
         nullif(b.metadata ->> 'contentLevel', '')::smallint candidate_marker,
         nullif(b.metadata ->> 'domainLevel', '')::smallint candidate_term_level,
         coalesce((b.metadata ->> 'lowRated')::boolean, false) low_rated,
         coalesce((b.metadata ->> 'soldOut')::boolean, false) sold_out,
         ' ' || public.hyper_text_normalized(coalesce(b.metadata ->> 'verticalKey', '') || ' ' || coalesce(b.metadata ->> 'domain', '') || ' '
                                             || b.title || ' ' || coalesce(b.subtitle, '')) || ' ' item_norm
  from base b
 ), eligible as (
  select c.kind, c.entity_id, c.title, c.subtitle, c.href, c.score, c.low_rated,
         (c.candidate_domain is not distinct from x.domain_key) in_field,
         c.metadata ->> 'section' sec,
         nullif(c.metadata ->> 'pricePaise', '')::numeric price,
         c.rank_reasons || array[
           case when c.candidate_domain = x.domain_key then
                  -- 231 (#5): "Same learning field" only when the item shares the
                  -- subject that put the learner in the field; the same broad
                  -- field otherwise ("Full Stack Web" is not "Java developer").
                  case when exists (select 1 from unnest(x.terms) as t(term) where c.item_norm like '% ' || t.term || ' %')
                       then case when c.candidate_marker is null then 'Same learning field' else 'Same learning field · same or next level' end
                       else 'Related to your learning field' end
                else coalesce((select t.reason from public.learning_domain_transitions t
                                where t.source_domain = x.domain_key and t.target_domain = c.candidate_domain and t.active limit 1), 'Curated next step') end
         ] rank_reasons,
         c.metadata || jsonb_strip_nulls(jsonb_build_object(
           'learningLevel', coalesce(c.candidate_marker, c.candidate_term_level), 'contextSource', x.source)) metadata
  from classified c cross join ctx x cross join flag f cross join prefs pr
  where f.ok
    and public.hyper_transition_allowed(x.domain_key, x.level, c.candidate_domain, c.candidate_marker, c.candidate_term_level, pr.explore_ok)
    and not c.sold_out
    and not (c.kind = 'session' and exists (
          select 1 from public.session_participants sp
           where sp.session_id::text = c.entity_id and sp.user_id = auth.uid() and sp.seat_status <> 'released'))
    and not (c.kind = 'campaign' and exists (
          select 1 from public.campaign_members cm where cm.campaign_id::text = c.entity_id and cm.user_id = auth.uid()))
    and not (c.kind = 'campaign' and exists (
          select 1 from public.campaigns cg where cg.id::text = c.entity_id and cg.originator_id = auth.uid()))
 ), ranked as (
   select e.*,
          row_number() over (partition by e.sec is null order by e.low_rated, e.score desc, e.title, e.entity_id) overall_rank,
          row_number() over (partition by e.sec is null, e.in_field order by e.low_rated, e.score desc, e.title, e.entity_id) bucket_rank,
          count(*) filter (where e.sec is null and e.in_field) over () n_in
     from eligible e
 ), placed as (
   -- 249 (#26): the search rule — at most pct% of the main shelf is another field
   select r.*,
          case when r.in_field or k.pct >= 100 then null::bigint
               when k.pct <= 0 then 0::bigint
               else floor(r.n_in * k.pct::numeric / (100 - k.pct))::bigint end oof_allowed,
          case when k.pct > 0 and k.pct < 100
               then r.bucket_rank::numeric / case when r.in_field then 100 - k.pct else k.pct end
               else r.overall_rank::numeric end pos
     from ranked r cross join knobs k
 ), main as (
   select pl.*,
          row_number() over (order by pl.pos, (not pl.in_field), pl.low_rated, pl.score desc, pl.title, pl.entity_id) rn,
          row_number() over (partition by pl.kind, pl.in_field order by pl.low_rated, pl.score desc, pl.title, pl.entity_id) kind_rn
     from placed pl
    where pl.sec is null and (pl.oof_allowed is null or pl.bucket_rank <= pl.oof_allowed)
 ), main_ordered as (
   -- 239 (#3, #57): the best learning group in the field is within the first four
   select m.*, count(*) over () n_main,
          row_number() over (order by case when m.kind = 'campaign' and m.in_field and m.kind_rn = 1 and not m.low_rated
                                           then least(m.rn, 3.5) else m.rn end, m.rn) ord
     from main m
 ), main_page as (
   select mo.* from main_ordered mo cross join knobs k where mo.ord > k.off and mo.ord <= k.off + k.lim
 ), explore_extra as (
   select pl.*, row_number() over (order by pl.bucket_rank) xord
     from placed pl cross join knobs k cross join prefs pr
    where k.off = 0 and k.pct > 0 and pr.explore_ok and pl.sec is null and not pl.low_rated
      and pl.oof_allowed is not null and pl.bucket_rank > pl.oof_allowed
 ), budget_extra as (
   select pl.*, row_number() over (order by pl.price nulls last, pl.score desc, pl.entity_id) xord
     from placed pl cross join knobs k
    where k.off = 0 and pl.sec = 'above_budget' and pl.in_field and not pl.low_rated
 )
 select x.kind, x.entity_id, x.title, x.subtitle, x.href, x.score, x.rank_reasons, x.metadata, x.total_count
   from (
     select mp.kind, mp.entity_id, mp.title, mp.subtitle, mp.href, mp.score, mp.rank_reasons, mp.metadata,
            mp.n_main total_count, 0 grp, mp.ord
       from main_page mp
     union all
     select e.kind, e.entity_id, e.title, e.subtitle, e.href, e.score, e.rank_reasons,
            e.metadata || jsonb_build_object('section', 'also_worth_a_look'),
            (select count(*) from main), 1, e.xord
       from explore_extra e cross join knobs k
      where e.xord <= greatest(3, k.lim - (select count(*) from main_page))
     union all
     select b.kind, b.entity_id, b.title, b.subtitle, b.href, b.score, b.rank_reasons, b.metadata,
            (select count(*) from main), 2, b.xord
       from budget_extra b
      where b.xord <= 3
   ) x
  order by x.grp, x.ord;
$function$;

-- ── 5. Proof, in the chain ───────────────────────────────────────────────
do $proof$
begin
  -- the edited functions compile and run, signed out and with no data
  perform * from public.recommend_learning_feed_hyper_r3('python under 500 on weekend evenings', null, null, 12, 0, false, true);
  perform * from public.recommend_learning_feed_hyper_r3(null, null, null, 12, 0, false, true);
  perform * from public.recommend_learning_feed_explore_hyper('interview', null, null, 10, 0, false, true);
  perform * from public.recommend_learning_feed_explore_hyper('interview', null, null, 10, 10, false, true);
  perform * from public.recommend_learning_feed_strict(null, null, null, 10, 0, false, true);

  -- the flag ships off, and a child of the hyper flag
  if exists (select 1 from public.feature_flags f
              where f.key = 'enableRecommendationExplicitConstraints'
                and (f.rollout <> 'none' or f.enabled or f.parent_key is distinct from 'enableHyperPersonalRecommendations')) then
    raise exception '249: the explicit-constraints flag did not ship off under the hyper flag';
  end if;

  -- the classic path is untouched (239's guarantee, re-asserted)
  if position('constraints_flag' in (select p.prosrc from pg_proc p
       where p.oid = 'public.recommend_learning_feed(text,text,text,integer,integer)'::regprocedure)) > 0 then
    raise exception '249: the classic feed was edited';
  end if;
end $proof$;
