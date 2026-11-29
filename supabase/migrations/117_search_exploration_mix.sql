-- ═══════════════════════════════════════════════════════════════════════
--  117 — SEARCH RESULTS MIX IN A CONFIGURABLE SHARE OF OUTSIDE-YOUR-FIELD
--  CONTENT, THE WAY A FEED ALGORITHM WOULD — WITH A PER-LEARNER OPT-OUT
--
--  `enableStrictDomainRecommendations` (098/099) already keeps the
--  AUTOMATIC, no-query homepage feed inside a learner's current field —
--  but only there. Explicit search has always been intentionally
--  unrestricted (`src/lib/recommendations/service.ts`'s own comment: "no
--  cross-domain filler shown... Explicit user search remains broad"),
--  which is correct for someone who typed something specific, but leaves
--  no equivalent of a normal feed's "mostly what you're in to, with a
--  deliberate slice of something else" mix.
--
--  ⚠️  THIS IS A RE-RANKING LAYER, NOT A NEW MATCHING RULE. It calls
--      `recommend_learning_feed`/`_hyper` for a larger candidate pool and
--      only reorders/selects among rows those functions ALREADY matched
--      and scored — no session, campaign, mentor, note or pool-matching
--      eligibility predicate is touched, duplicated or re-derived here.
--      Pool matching (110/111) is a fully separate RPC
--      (`check_pool_matches`) this migration does not call or alter at all.
--
--  ⚠️  A LEARNER WITH NO RESOLVABLE FOCUS, OR WHO OPTED OUT, GETS THE
--      OLD BEHAVIOUR EXACTLY — a straight passthrough to `_hyper`/base,
--      not a degraded version of the mix. Anonymous search also passes
--      through unchanged: there is no personal field to mix around.
--
--  ⚠️  THE RATIO IS ADMIN-CONFIGURABLE, NOT A CODE CONSTANT — same
--      instinct as `pool_request_settings` (110): default 20% outside a
--      learner's field, changeable without a deploy.
-- ═══════════════════════════════════════════════════════════════════════

create table public.search_exploration_settings (
  id              int primary key default 1 check (id = 1),
  exploration_pct int not null default 20 check (exploration_pct between 0 and 100),
  updated_by      uuid references public.profiles(id),
  updated_at      timestamptz not null default now()
);

alter table public.search_exploration_settings enable row level security;
create policy search_exploration_settings_read on public.search_exploration_settings for select using (true);
insert into public.search_exploration_settings (id) values (1) on conflict (id) do nothing;

create or replace function public.admin_set_search_exploration_settings(
  p_exploration_pct int, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (
    select 1 from public.admin_profiles where user_id = v_uid and 'platform' = any(scopes)
  ) then raise exception 'SCOPE_REQUIRED'; end if;
  if p_exploration_pct < 0 or p_exploration_pct > 100 then raise exception 'VALIDATION_FAILED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  update public.search_exploration_settings
     set exploration_pct = p_exploration_pct, updated_by = v_uid, updated_at = now()
   where id = 1;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'search_exploration_settings.updated', 'search_exploration_settings', '1', p_reason,
          jsonb_build_object('explorationPct', p_exploration_pct));
end;
$$;

-- ── Per-learner opt-out ──────────────────────────────────────────────
alter table public.recommendation_preferences
  add column explore_outside_focus boolean not null default true;

comment on column public.recommendation_preferences.explore_outside_focus is
  'When false, search stays entirely inside the learner''s current field — the same restriction enableStrictDomainRecommendations already applies to the automatic feed, opted into for search specifically.';

create or replace function public.set_search_exploration_preference(p_enabled boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  insert into public.recommendation_preferences (user_id, explore_outside_focus)
  values (v_uid, coalesce(p_enabled, true))
  on conflict (user_id) do update set explore_outside_focus = coalesce(p_enabled, true);
end;
$$;

/**
 * Explicit search, mixed. Falls through to `_hyper`/base UNCHANGED when
 * there is no signed-in learner, no resolvable focus domain, the learner
 * opted out, or the configured ratio is 0 or 100 (nothing to mix).
 *
 * The interleave uses the same rank/weight trick 082's kind-diversity
 * already relies on: an item at rank R within a bucket weighted W is
 * given position R/W, and ordering everything by position produces a
 * proportional interleave rather than two clumped halves — a search
 * scrolled 20 rows deep still sees the ratio, not all of one bucket first.
 */
create or replace function public.recommend_learning_feed_explore(
  p_query text default null,
  p_vertical text default null,
  p_language text default null,
  p_limit integer default 12,
  p_offset integer default 0,
  p_use_tone boolean default false,
  p_use_behavior boolean default false
)
returns table(kind text,entity_id text,title text,subtitle text,href text,score numeric,rank_reasons text[],metadata jsonb,total_count bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_domain text;
  v_explore_ok boolean := true;
  v_pct int;
  v_hyper_on boolean;
  v_lim int := greatest(1, least(coalesce(p_limit, 12), 30));
  v_off int := greatest(0, coalesce(p_offset, 0));
  v_pool_size int;
begin
  v_hyper_on := coalesce(
    (select f.enabled from public.feature_flags_for_current_user('learner') f where f.key = 'enableHyperPersonalRecommendations'),
    false
  );

  if v_uid is not null then
    select c.domain_key into v_domain from public.strict_learning_context_for_user(v_uid) c limit 1;
    select coalesce(rp.explore_outside_focus, true) into v_explore_ok
      from public.recommendation_preferences rp where rp.user_id = v_uid;
  end if;

  select exploration_pct into v_pct from public.search_exploration_settings where id = 1;
  v_pct := coalesce(v_pct, 20);

  if v_domain is null or v_explore_ok is false or v_pct <= 0 or v_pct >= 100 then
    if v_hyper_on then
      return query select * from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, v_lim, v_off, p_use_tone, p_use_behavior);
    else
      return query select * from public.recommend_learning_feed(p_query, p_vertical, p_language, v_lim, v_off);
    end if;
    return;
  end if;

  v_pool_size := least(120, v_lim * 4);

  return query
  with pool as (
    select * from public.recommend_learning_feed_hyper(p_query, p_vertical, p_language, v_pool_size, 0, p_use_tone, p_use_behavior) where v_hyper_on
    union all
    select * from public.recommend_learning_feed(p_query, p_vertical, p_language, v_pool_size, 0) where not v_hyper_on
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
    select kind,entity_id,title,subtitle,href,score,rank_reasons,metadata,
           (rnk::numeric / (100 - v_pct)) as pos
    from in_domain
    union all
    select kind,entity_id,title,subtitle,href,score,rank_reasons,metadata,
           (rnk::numeric / v_pct) as pos
    from out_domain
  ),
  total as (
    -- The candidate-pool size, not the base function's true unbounded
    -- total — pagination is approximate under mixing, the same honest
    -- tradeoff 082's diversity interleaving already accepted.
    select count(*) as n from positioned
  )
  select p.kind, p.entity_id, p.title, p.subtitle, p.href, p.score, p.rank_reasons, p.metadata, t.n
  from positioned p cross join total t
  order by p.pos, p.score desc
  limit v_lim offset v_off;
end;
$$;

revoke all on function public.admin_set_search_exploration_settings(int,text) from public,anon,authenticated;
grant execute on function public.admin_set_search_exploration_settings(int,text) to authenticated;
revoke all on function public.set_search_exploration_preference(boolean) from public,anon,authenticated;
grant execute on function public.set_search_exploration_preference(boolean) to authenticated;
revoke all on function public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean) from public;
grant execute on function public.recommend_learning_feed_explore(text,text,text,integer,integer,boolean,boolean) to anon,authenticated;
