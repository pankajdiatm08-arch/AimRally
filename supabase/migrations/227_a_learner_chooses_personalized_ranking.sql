-- ═══════════════════════════════════════════════════════════════════════
--  227 — A LEARNER CHOOSES PERSONALIZED RANKING. TWO SWITCHES, ADMIN WINS.
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's rule, in full:
--
--    admin flag `enableHyperPersonalRecommendations` OFF
--        → the feature does not exist. Classic ranking, exactly as today.
--    admin ON, and this learner's choice is
--        null  (never asked)  → classic ranking
--        false (said no)      → classic ranking
--        true  (said yes)     → the hyper-personal path
--
--  Before this, the admin flag alone decided, so switching it on turned
--  personalization on for every learner at once with no say of their own.
--
--  ⚠️  ADDITIVE ONLY. NOTHING THAT EXISTS IS REDEFINED, ON PURPOSE.
--
--      · `recommendation_preferences` gains ONE nullable column. Null is
--        "never chosen", which is a real third state: it is what decides
--        whether the one-time "Get better matches" prompt may appear.
--      · `set_recommendation_preferences` (093) is NOT touched. Its upsert
--        names its own five columns, so saving digest settings can never
--        clobber this choice — asserted below rather than assumed.
--      · `recommend_learning_feed_explore` (171) is NOT touched. It still
--        decides hyper-vs-base from the admin flag, so every existing caller
--        gets byte-identical results. The application only calls it for a
--        learner who has opted in.
--      · NEW `set_recommendation_personalization` — the only writer.
--      · NEW `recommend_learning_feed_explore_classic` — 171's body with the
--        hyper branch removed. It is what "classic ranking" means while the
--        admin flag is ON for a learner who has not opted in; with the flag
--        OFF it returns exactly what 171 returns, row for row.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.recommendation_preferences
  add column if not exists personalized boolean default null;

comment on column public.recommendation_preferences.personalized is
  'The learner''s own switch for personalized ranking (227). null = never chosen, true = on, false = off. Only effective while the admin flag enableHyperPersonalRecommendations is on; null and false both mean classic ranking.';

-- ── The only writer ─────────────────────────────────────────────────────
-- Writes the CALLER's row and nothing else: there is no user parameter to
-- forge. `null` clears the choice back to "never asked"; the product UI never
-- sends it, but the QA probe uses it to put a borrowed persona back.
--
-- Fails closed on the admin flag, resolved for the learner audience — the
-- same resolution 171 uses — so a stale page cannot record a choice for a
-- feature that is switched off.
create or replace function public.set_recommendation_personalization(p_personalized boolean)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  if not exists (
    select 1 from public.role_memberships rm
     where rm.user_id = v_uid and rm.role = 'learner' and rm.status = 'active'
  ) then
    raise exception 'ROLE_NOT_HELD';
  end if;

  if not coalesce(
    (select f.enabled from public.feature_flags_for_current_user('learner') f
      where f.key = 'enableHyperPersonalRecommendations'),
    false
  ) then
    raise exception 'FEATURE_DISABLED';
  end if;

  insert into public.recommendation_preferences (user_id, personalized)
  values (v_uid, p_personalized)
  on conflict (user_id) do update
     set personalized = excluded.personalized,
         updated_at = now();

  return p_personalized;
end;
$$;

revoke all on function public.set_recommendation_personalization(boolean) from public, anon, authenticated;
grant execute on function public.set_recommendation_personalization(boolean) to authenticated;

-- ── Classic ranking while the admin flag is on ──────────────────────────
-- 171's `recommend_learning_feed_explore` with `v_hyper_on` removed: the
-- passthrough and the exploration mix (117) both draw from the base feed
-- only. Every identifier is qualified, because every name in `returns
-- table (…)` is a plpgsql variable here — the 42702 family 171 exists for.
create or replace function public.recommend_learning_feed_explore_classic(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_limit integer default 12,
  p_offset integer default 0
)
returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_domain text;
  v_explore_ok boolean := true;
  v_pct int;
  v_lim int := greatest(1, least(coalesce(p_limit, 12), 30));
  v_off int := greatest(0, coalesce(p_offset, 0));
  v_pool_size int;
begin
  if v_uid is not null then
    select c.domain_key into v_domain from public.strict_learning_context_for_user(v_uid) c limit 1;
    select coalesce(rp.explore_outside_focus, true) into v_explore_ok
      from public.recommendation_preferences rp where rp.user_id = v_uid;
  end if;

  select s.exploration_pct into v_pct from public.search_exploration_settings s where s.id = 1;
  v_pct := coalesce(v_pct, 20);

  if v_domain is null or v_explore_ok is false or v_pct <= 0 or v_pct >= 100 then
    return query select * from public.recommend_learning_feed(p_query, p_vertical, p_language, v_lim, v_off);
    return;
  end if;

  v_pool_size := least(120, v_lim * 4);

  return query
  with pool as (
    select * from public.recommend_learning_feed(p_query, p_vertical, p_language, v_pool_size, 0)
  ),
  classified as (
    select p.*, d.domain_key candidate_domain
    from pool p
    left join lateral public.learning_domain_from_text(
      coalesce(p.metadata->>'verticalKey','')||' '||coalesce(p.metadata->>'domain','')||' '||coalesce(p.metadata->>'query','')||' '||p.title||' '||p.subtitle
    ) d on true
  ),
  in_domain as (
    select c.*, row_number() over (order by c.score desc, c.title, c.entity_id) as rnk
    from classified c where c.candidate_domain = v_domain
  ),
  out_domain as (
    select c.*, row_number() over (order by c.score desc, c.title, c.entity_id) as rnk
    from classified c where c.candidate_domain is distinct from v_domain
  ),
  positioned as (
    select i.kind, i.entity_id, i.title, i.subtitle, i.href, i.score, i.rank_reasons, i.metadata,
           (i.rnk::numeric / (100 - v_pct)) as pos
    from in_domain i
    union all
    select o.kind, o.entity_id, o.title, o.subtitle, o.href, o.score, o.rank_reasons, o.metadata,
           (o.rnk::numeric / v_pct) as pos
    from out_domain o
  ),
  total as (
    select count(*) as n from positioned
  )
  select p.kind, p.entity_id, p.title, p.subtitle, p.href, p.score, p.rank_reasons, p.metadata, t.n
  from positioned p cross join total t
  order by p.pos, p.score desc
  limit v_lim offset v_off;
end;
$$;

revoke all on function public.recommend_learning_feed_explore_classic(text,text,text,integer,integer) from public, anon, authenticated;
grant execute on function public.recommend_learning_feed_explore_classic(text,text,text,integer,integer) to anon, authenticated;

-- ── In-chain: applying proves nothing about a body (CLAUDE.md) ──────────
do $$
declare
  v_col record;
  v_def text;
begin
  select c.is_nullable, c.column_default into v_col
    from information_schema.columns c
   where c.table_schema = 'public'
     and c.table_name = 'recommendation_preferences'
     and c.column_name = 'personalized';
  if not found then
    raise exception '227: recommendation_preferences.personalized was not added';
  end if;
  if v_col.is_nullable <> 'YES' then
    raise exception '227: personalized must be nullable - null is the never-chosen state';
  end if;
  if v_col.column_default is not null then
    raise exception '227: personalized must default to NULL, found %', v_col.column_default;
  end if;

  v_def := pg_get_functiondef('public.set_recommendation_personalization(boolean)'::regprocedure);
  if position('insert into public.recommendation_preferences (user_id, personalized)' in v_def) = 0
     or position('set personalized = excluded.personalized' in v_def) = 0 then
    raise exception '227: set_recommendation_personalization does not write the personalized column';
  end if;
  if position('enableHyperPersonalRecommendations' in v_def) = 0 or position('FEATURE_DISABLED' in v_def) = 0 then
    raise exception '227: set_recommendation_personalization does not fail closed on the admin flag';
  end if;

  -- The digest-settings writer must stay blind to the new column, or saving
  -- a cadence would silently reset somebody's choice.
  if position('personalized' in pg_get_functiondef(
       'public.set_recommendation_preferences(boolean,boolean,text,integer,boolean)'::regprocedure)) > 0 then
    raise exception '227: set_recommendation_preferences now touches personalized - it would clobber the choice';
  end if;

  v_def := pg_get_functiondef('public.recommend_learning_feed_explore_classic(text,text,text,integer,integer)'::regprocedure);
  if position('recommend_learning_feed_hyper' in v_def) > 0 then
    raise exception '227: the classic ranker reaches the hyper ranker';
  end if;

  -- And it runs. Unauthenticated, so this exercises the passthrough; the
  -- mix branch is exercised as a real learner by
  -- src/lib/db/pglite/personalizationGate.test.ts.
  perform * from public.recommend_learning_feed_explore_classic(null, null, null, 1, 0);

  -- A setter that accepted a caller with no identity would write a row
  -- keyed to nobody. It must refuse, and for that reason.
  begin
    perform public.set_recommendation_personalization(true);
    raise exception '227: set_recommendation_personalization accepted an anonymous caller';
  exception when others then
    if sqlerrm not like '%UNAUTHENTICATED%' then
      raise exception '227: the anonymous setter call failed for the wrong reason: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;
