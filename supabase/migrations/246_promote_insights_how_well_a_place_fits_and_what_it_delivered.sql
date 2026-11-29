-- ═══════════════════════════════════════════════════════════════════════
--  246 — PROMOTE INSIGHTS: HOW WELL A PLACE FITS A POOL, AND WHAT EACH
--        PLACE ACTUALLY DELIVERED
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's acceptance cases S3 #30, #32, #34, #35, #37, #38, #94, #95,
--  #115, #116, #117, #118, #119 and #120, which were "not built".
--
--  WHAT IT ADDS, ALL BEHIND `enablePromoteInsights` (a child of
--  `enablePromoteChannels`), SHIPPED OFF:
--
--   · FACTS staff check about a place (`promotion_place_facts`): whether
--     its posting rules allow links (#37), its member count (#35), when it
--     was last active and when that was checked (#30, #34). And its TOPICS
--     (`promotion_place_topics`), which are keys of 235's
--     `demand_topic_concepts` — data, never a word list.
--   · `promote_insights(pool)`, one read with everything the server needs:
--     the pool's own words (its concepts are read from them in TypeScript
--     by 235's `understandCampaign`, the same reader demand signals use),
--     each candidate place with its facts, topics and HISTORY on similar
--     pools (#38, #95), and this pool's FUNNEL per place: visits, credited
--     joins, every touch on the way (#94), payments (#115), refunds — which
--     are not healthy conversions (#118) — attendance (#116), completion
--     (#117), repeat buyers and their value (#119), and the partner-supply
--     funnel (#120).
--
--  ⚠️  THE FIT ARITHMETIC IS NOT IN SQL. It is written once, in
--      `src/lib/promote/insights/scoring.ts`, and runs on the server for
--      every driver on what this function returns, so there is no second
--      copy to drift. This migration only gathers facts.
--
--  ⚠️  ATTRIBUTION IS 228's RULE, UNCHANGED. A join is credited to the LAST
--      place the member arrived through in the 30 days before joining; the
--      originator and the accepted partner are never joiners. The other
--      touches in that window are kept as the PATH. A partner application
--      is credited the same way: the last place before it was submitted.
--
--  ⚠️  MONEY IS READ, NEVER WRITTEN, AND STAYS PAISE. "Paid" is an order
--      that reached capture (paid_held, released, refunded,
--      partially_refunded, charged_back). A joiner is "healthy" when they
--      paid and nothing of theirs on this pool was refunded or charged back.
--
--  WHO: the pool's organiser (228's rule) or platform staff, with BOTH
--  flags on for the caller — staff preview it through a listed override,
--  like any flag. Staff edit facts with the `platform` scope only, flag on
--  or off, so places can be checked before the feature is switched on —
--  228's rule for its own staff functions. Every edit is audited.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Facts staff keep about a place ───────────────────────────────────
create table if not exists public.promotion_place_facts (
  channel_id       uuid primary key references public.promotion_channels(id) on delete cascade,
  -- null = the posting rules have not been checked
  links_allowed    boolean,
  member_count     integer check (member_count is null or member_count >= 0),
  last_activity_at timestamptz,
  last_verified_at timestamptz,
  activity_note    text check (activity_note is null or length(btrim(activity_note)) between 1 and 300),
  updated_by       uuid references public.profiles(id) on delete set null,
  updated_at       timestamptz not null default now()
);

create table if not exists public.promotion_place_topics (
  channel_id  uuid not null references public.promotion_channels(id) on delete cascade,
  concept_key text not null references public.demand_topic_concepts(key) on update cascade on delete cascade,
  primary key (channel_id, concept_key)
);

create table if not exists public.promotion_insight_settings (
  id                       boolean primary key default true check (id),
  stale_after_days         integer not null default 90   check (stale_after_days between 1 and 3650),
  stale_penalty            integer not null default 25   check (stale_penalty between 0 and 100),
  unknown_activity_penalty integer not null default 5    check (unknown_activity_penalty between 0 and 100),
  min_sample_visits        integer not null default 20   check (min_sample_visits between 1 and 100000),
  prior_visits             integer not null default 10   check (prior_visits between 0 and 100000),
  history_boost_cap        integer not null default 10   check (history_boost_cap between 0 and 100),
  full_boost_rate_bp       integer not null default 1000 check (full_boost_rate_bp between 1 and 10000),
  size_points_max          integer not null default 5    check (size_points_max between 0 and 20),
  -- Below this many people, an organiser sees how many joiners bought again
  -- but not what they spent, so one person's spending is never readable.
  repeat_value_min_people  integer not null default 3    check (repeat_value_min_people between 1 and 1000),
  updated_by               uuid references public.profiles(id) on delete set null,
  updated_at               timestamptz not null default now()
);
insert into public.promotion_insight_settings (id) values (true) on conflict (id) do nothing;

alter table public.promotion_place_facts enable row level security;
alter table public.promotion_place_topics enable row level security;
alter table public.promotion_insight_settings enable row level security;
revoke all on public.promotion_place_facts from public, anon, authenticated;
revoke all on public.promotion_place_topics from public, anon, authenticated;
revoke all on public.promotion_insight_settings from public, anon, authenticated;

comment on table public.promotion_place_facts is
  'What staff checked about a Promote place (246): links allowed, members, last activity, when it was checked. RLS on and no policy: read through promote_insights, written through promote_admin_save_place_facts (audited).';
comment on table public.promotion_place_topics is
  'A Promote place''s topics, as demand_topic_concepts keys (246). Data, edited by staff.';
comment on table public.promotion_insight_settings is
  'The thresholds the place-fit score uses (246). One row.';

-- ── 2. The flag, shipped OFF ────────────────────────────────────────────
--  ⚠️  `rollout = 'none'` IS THE OFF SWITCH; `enabled` is derived by
--      `sync_flag_rollout` (125). All three audiences explicit `false`,
--      because NULL inherits the master.
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enablePromoteInsights',
  'Promote insights: how well each place fits and what it delivered',
  'Show a pool''s organiser how well each Promote place fits the pool — topics, language, recent activity, posting rules on links, size and results on similar pools, every point explained — and what each place delivered: visits, joins with every place touched on the way, payments, refunds, attendance, completion, repeat buyers and partners who applied. Staff record the facts about each place. Needs Promote on.',
  'growth', 'medium', 'beta',
  'none', false, false, false,
  false, true, 'enablePromoteChannels'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = false,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = 'enablePromoteChannels',
  rollout = 'none';

-- ── 3. Internal readers ─────────────────────────────────────────────────
-- Who joined through which place, and every place they touched on the way.
create or replace function public.promote_joiner_paths(p_campaign_id uuid)
returns table (user_id uuid, joined_at timestamptz, credited_ref text, path text[])
language sql stable security definer set search_path = public
as $$
  select m.user_id, m.joined_at,
         (array_agg(pv.channel_ref order by pv.visited_at desc, pv.id desc))[1],
         array_agg(pv.channel_ref order by pv.visited_at, pv.id)
    from public.campaign_members m
    join public.campaigns c on c.id = m.campaign_id
    join public.promotion_visits pv
      on pv.campaign_id = m.campaign_id
     and pv.visitor_id = m.user_id
     and pv.visited_at <= m.joined_at
     and pv.visited_at >= m.joined_at - interval '30 days'
   where m.campaign_id = p_campaign_id
     and m.user_id <> c.originator_id
     and m.user_id is distinct from c.mentor_id
   group by m.user_id, m.joined_at;
$$;

-- One pool's orders, and what each became.
create or replace function public.promote_pool_orders(p_campaign_id uuid)
returns table (learner_id uuid, amount_paise integer, refunded_paise integer, paid boolean, healthy boolean)
language sql stable security definer set search_path = public
as $$
  select po.learner_id, po.amount_paise, po.refunded_paise,
         po.status in ('paid_held', 'released', 'refunded', 'partially_refunded', 'charged_back'),
         po.status in ('paid_held', 'released') and po.refunded_paise = 0
    from public.payment_orders po
   where po.campaign_id = p_campaign_id
      or po.session_id in (select s.id from public.sessions s where s.campaign_id = p_campaign_id);
$$;

-- Joiners of one pool who count as a healthy conversion, per credited place.
create or replace function public.promote_healthy_joins(p_campaign_id uuid)
returns table (credited_ref text, healthy integer)
language sql stable security definer set search_path = public
as $$
  with o as (select * from public.promote_pool_orders(p_campaign_id))
  select jp.credited_ref, count(*)::int
    from public.promote_joiner_paths(p_campaign_id) jp
   where exists (select 1 from o where o.learner_id = jp.user_id and o.healthy)
     and not exists (select 1 from o where o.learner_id = jp.user_id and o.paid and not o.healthy)
   group by jp.credited_ref;
$$;

revoke all on function public.promote_joiner_paths(uuid) from public, anon, authenticated;
revoke all on function public.promote_pool_orders(uuid) from public, anon, authenticated;
revoke all on function public.promote_healthy_joins(uuid) from public, anon, authenticated;

-- ── 4. The read ─────────────────────────────────────────────────────────
create or replace function public.promote_insights(p_campaign_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_staff    boolean;
  v_campaign public.campaigns%rowtype;
  v_vertical text;
  v_lang     text;
  v_source   text;
  v_set      public.promotion_insight_settings%rowtype;
  v_places   json;
  v_funnel   json;
  v_paths    json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.flag_on_for_me('enablePromoteChannels') or not public.flag_on_for_me('enablePromoteInsights') then
    raise exception 'FEATURE_DISABLED';
  end if;
  select * into v_campaign from public.campaigns c where c.id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such pool'; end if;
  v_staff := public.has_scope('platform');
  if not v_staff and not public.promote_is_organizer(p_campaign_id) then
    raise exception 'FORBIDDEN: only this pool''s organiser sees how its places are doing';
  end if;

  select v.label into v_vertical from public.verticals v where v.key = v_campaign.vertical_key;
  select l.language, l.source into v_lang, v_source from public.promote_campaign_language(p_campaign_id) l;
  select * into v_set from public.promotion_insight_settings s where s.id;

  -- Candidate places: listed and tagged for the pool's track, in any
  -- language (the scorer weighs language). History is the same place on
  -- OTHER pools of the same track.
  with sibling_pools as (
    select oc.id from public.campaigns oc
     where oc.id <> p_campaign_id and oc.vertical_key = v_campaign.vertical_key
       and exists (select 1 from public.promotion_visits v where v.campaign_id = oc.id)
  ), hv as (
    select pv.channel_ref ref, count(distinct pv.campaign_id)::int pools, count(*)::int visits
      from public.promotion_visits pv join sibling_pools s on s.id = pv.campaign_id
     group by pv.channel_ref
  ), hh as (
    select h.credited_ref ref, sum(h.healthy)::int healthy
      from sibling_pools s cross join lateral public.promote_healthy_joins(s.id) h
     group by h.credited_ref
  )
  select coalesce(json_agg(json_build_object(
           'id', pc.id, 'ref', 'ch_' || pc.id::text, 'name', pc.name, 'kind', pc.kind,
           'languages', pc.languages, 'sort_weight', pc.sort_weight, 'join_mode', pc.join_mode,
           'topics', coalesce((select json_agg(pt.concept_key order by pt.concept_key)
                                 from public.promotion_place_topics pt where pt.channel_id = pc.id), '[]'::json),
           'links_allowed', pf.links_allowed, 'member_count', pf.member_count,
           'last_activity_at', pf.last_activity_at, 'last_verified_at', pf.last_verified_at,
           'activity_note', pf.activity_note,
           'history', json_build_object('pools', coalesce(hv.pools, 0), 'visits', coalesce(hv.visits, 0),
                                        'healthy', coalesce(hh.healthy, 0)))
         order by pc.sort_weight desc, lower(pc.name) collate "C", pc.id), '[]'::json)
    into v_places
    from public.promotion_channels pc
    left join public.promotion_place_facts pf on pf.channel_id = pc.id
    left join hv on hv.ref = 'ch_' || pc.id::text
    left join hh on hh.ref = 'ch_' || pc.id::text
   where pc.is_active and pc.approved_at is not null and pc.rejected_at is null
     and v_campaign.vertical_key = any (pc.vertical_tags);

  -- This pool's funnel, per place it arrived through.
  with jp as (
    select * from public.promote_joiner_paths(p_campaign_id)
  ), o as (
    select * from public.promote_pool_orders(p_campaign_id)
  ), refs as (
    select pv.channel_ref ref, count(*)::int visits, count(distinct pv.visitor_id)::int visitors
      from public.promotion_visits pv
     where pv.campaign_id = p_campaign_id
     group by pv.channel_ref
  ), per_joiner as (
    select jp.user_id, jp.credited_ref,
           cardinality(jp.path) > 1 multi_touch,
           coalesce((select bool_or(o.paid) from o where o.learner_id = jp.user_id), false) paid,
           coalesce((select sum(o.amount_paise) filter (where o.paid) from o where o.learner_id = jp.user_id), 0) paid_paise,
           coalesce((select bool_or(o.paid and not o.healthy) from o where o.learner_id = jp.user_id), false) refunded,
           coalesce((select sum(o.refunded_paise) from o where o.learner_id = jp.user_id), 0) refunded_paise,
           coalesce((select bool_or(o.healthy) and not bool_or(o.paid and not o.healthy) from o where o.learner_id = jp.user_id), false) healthy,
           coalesce((select sum(o.amount_paise) filter (where o.healthy) from o where o.learner_id = jp.user_id), 0) healthy_paise,
           exists (select 1 from public.sessions s
                    where s.campaign_id = p_campaign_id
                      and (exists (select 1 from public.session_participants sp
                                    where sp.session_id = s.id and sp.user_id = jp.user_id and sp.attended)
                           or exists (select 1 from public.live_attendance la
                                       where la.session_id = s.id and la.user_id = jp.user_id))) attended,
           exists (select 1 from public.certificates ce join public.sessions s on s.id = ce.session_id
                    where s.campaign_id = p_campaign_id and ce.learner_id = jp.user_id) completed,
           -- Another class or pool bought after joining, kept and not refunded.
           coalesce((select sum(po.amount_paise) from public.payment_orders po
                      where po.learner_id = jp.user_id
                        and po.status in ('paid_held', 'released') and po.refunded_paise = 0
                        and po.paid_at > jp.joined_at
                        and po.campaign_id is distinct from p_campaign_id
                        and not exists (select 1 from public.sessions s
                                         where s.id = po.session_id and s.campaign_id = p_campaign_id)), 0) repeat_paise
      from jp
  ), per_place as (
    select pj.credited_ref ref,
           count(*)::int joins,
           count(*) filter (where pj.multi_touch)::int multi_touch_joins,
           count(*) filter (where pj.paid)::int paid,
           sum(pj.paid_paise)::bigint captured_paise,
           count(*) filter (where pj.refunded)::int refunded,
           sum(pj.refunded_paise)::bigint refunded_paise,
           count(*) filter (where pj.healthy)::int healthy,
           sum(pj.healthy_paise)::bigint healthy_paise,
           count(*) filter (where pj.attended)::int attended,
           count(*) filter (where pj.completed)::int completed,
           count(*) filter (where pj.repeat_paise > 0)::int repeat_buyers,
           sum(pj.repeat_paise)::bigint repeat_value_paise
      from per_joiner pj
     group by pj.credited_ref
  ), assists as (
    -- Touched on the way to joining, credited elsewhere.
    select t.ref, count(distinct jp.user_id)::int n
      from jp cross join lateral unnest(jp.path) as t(ref)
     where t.ref <> jp.credited_ref
     group by t.ref
  ), applicants as (
    -- #120: a partner application, credited to the last place its author
    -- arrived through in the 30 days before submitting it.
    select distinct on (vs.user_id) vs.user_id, vs.status, pv.channel_ref ref
      from public.verification_submissions vs
      join public.promotion_visits pv
        on pv.campaign_id = p_campaign_id and pv.visitor_id = vs.user_id
       and pv.visited_at <= vs.created_at and pv.visited_at >= vs.created_at - interval '30 days'
     order by vs.user_id, (vs.status = 'approved') desc, vs.created_at, pv.visited_at desc, pv.id desc
  ), supply as (
    select a.ref, count(*)::int applied, count(*) filter (where a.status = 'approved')::int approved
      from applicants a group by a.ref
  ), partner as (
    -- The accepted partner, credited to the last place they arrived through.
    select (array_agg(pv.channel_ref order by pv.visited_at desc, pv.id desc))[1] ref
      from public.promotion_visits pv
     where pv.campaign_id = p_campaign_id
       and v_campaign.status = 'mentor_accepted'
       and pv.visitor_id = v_campaign.mentor_id
  ), allrefs as (
    select ref from refs union select ref from per_place union select ref from assists union select ref from supply
  )
  select coalesce(json_agg(json_build_object(
           'ref', a.ref,
           'name', coalesce(
             (select pc.name from public.promotion_channels pc where 'ch_' || pc.id::text = a.ref),
             -- An organiser's own place is named only to its owner (228).
             (select mc.label from public.promotion_my_channels mc where 'my_' || mc.id::text = a.ref and mc.owner_id = v_uid)),
           'own', a.ref like 'my\_%',
           'visits', coalesce(r.visits, 0), 'visitors', coalesce(r.visitors, 0),
           'joins', coalesce(p.joins, 0), 'assists', coalesce(x.n, 0), 'multi_touch_joins', coalesce(p.multi_touch_joins, 0),
           'paid', coalesce(p.paid, 0), 'captured_paise', coalesce(p.captured_paise, 0),
           'refunded', coalesce(p.refunded, 0), 'refunded_paise', coalesce(p.refunded_paise, 0),
           'healthy', coalesce(p.healthy, 0), 'healthy_paise', coalesce(p.healthy_paise, 0),
           'attended', coalesce(p.attended, 0), 'completed', coalesce(p.completed, 0),
           'repeat_buyers', coalesce(p.repeat_buyers, 0),
           'repeat_value_withheld', not v_staff and coalesce(p.repeat_buyers, 0) between 1 and v_set.repeat_value_min_people - 1,
           'repeat_value_paise', case when not v_staff and coalesce(p.repeat_buyers, 0) between 1 and v_set.repeat_value_min_people - 1
                                      then null else coalesce(p.repeat_value_paise, 0) end,
           'partners_applied', coalesce(s.applied, 0), 'partners_approved', coalesce(s.approved, 0),
           'partner_accepted', exists (select 1 from partner pa where pa.ref = a.ref))
         order by coalesce(p.healthy, 0) desc, coalesce(p.joins, 0) desc, coalesce(r.visits, 0) desc, a.ref), '[]'::json)
    into v_funnel
    from allrefs a
    left join refs r on r.ref = a.ref
    left join per_place p on p.ref = a.ref
    left join assists x on x.ref = a.ref
    left join supply s on s.ref = a.ref;

  -- #94: every touch path, aggregated; nobody is named.
  select coalesce(json_agg(json_build_object('path', t.path, 'credited', t.credited_ref, 'joiners', t.n)
                           order by t.n desc, t.credited_ref, array_to_string(t.path, ',')), '[]'::json)
    into v_paths
    from (select jp.path, jp.credited_ref, count(*)::int n
            from public.promote_joiner_paths(p_campaign_id) jp
           group by jp.path, jp.credited_ref) t;

  return json_build_object(
    'campaign', json_build_object(
      'id', v_campaign.id, 'title', v_campaign.title, 'description', v_campaign.description,
      'mentor_outline', v_campaign.mentor_outline, 'vertical_key', v_campaign.vertical_key,
      'vertical_label', v_vertical, 'status', v_campaign.status, 'has_partner', v_campaign.mentor_id is not null,
      'per_learner_paise', v_campaign.per_learner_paise),
    'language', v_lang,
    'language_source', v_source,
    'settings', json_build_object(
      'stale_after_days', v_set.stale_after_days, 'stale_penalty', v_set.stale_penalty,
      'unknown_activity_penalty', v_set.unknown_activity_penalty, 'min_sample_visits', v_set.min_sample_visits,
      'prior_visits', v_set.prior_visits, 'history_boost_cap', v_set.history_boost_cap,
      'full_boost_rate_bp', v_set.full_boost_rate_bp, 'size_points_max', v_set.size_points_max,
      'repeat_value_min_people', v_set.repeat_value_min_people),
    'places', v_places,
    'funnel', v_funnel,
    'paths', v_paths,
    'attribution_window_days', 30,
    'can_edit_facts', v_staff,
    'generated_at', now());
end;
$$;

revoke all on function public.promote_insights(uuid) from public, anon;
grant execute on function public.promote_insights(uuid) to authenticated, service_role;

comment on function public.promote_insights(uuid) is
  'Promote insights for one pool (246): the inputs the place-fit scorer needs and the funnel per place. Organiser or platform staff, both flags on. Counts and paise only; nobody is named.';

-- ── 5. Staff: the facts about each place ────────────────────────────────
create or replace function public.promote_admin_place_facts()
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  perform public.require_scope('platform');
  return json_build_object(
    'places', (
      select coalesce(json_agg(json_build_object(
               'id', pc.id, 'name', pc.name, 'kind', pc.kind, 'url', pc.url,
               'vertical_tags', pc.vertical_tags, 'languages', pc.languages, 'is_active', pc.is_active,
               'posting_notes', pc.posting_notes,
               'links_allowed', pf.links_allowed, 'member_count', pf.member_count,
               'last_activity_at', pf.last_activity_at, 'last_verified_at', pf.last_verified_at,
               'activity_note', pf.activity_note, 'updated_at', pf.updated_at,
               'topics', coalesce((select json_agg(pt.concept_key order by pt.concept_key)
                                     from public.promotion_place_topics pt where pt.channel_id = pc.id), '[]'::json))
             order by lower(pc.name) collate "C", pc.id), '[]'::json)
        from public.promotion_channels pc
        left join public.promotion_place_facts pf on pf.channel_id = pc.id
       where pc.approved_at is not null and pc.rejected_at is null),
    -- What a place can be about: 235's concepts, minus the generic wants
    -- ("preparation", "a study group"), which name no subject.
    'concepts', (
      select coalesce(json_agg(json_build_object('key', dc.key, 'label', dc.label, 'kind', dc.kind)
                               order by dc.label, dc.key), '[]'::json)
        from public.demand_topic_concepts dc
       where dc.active and dc.kind <> 'generic'));
end;
$$;

revoke all on function public.promote_admin_place_facts() from public, anon;
grant execute on function public.promote_admin_place_facts() to authenticated, service_role;

create or replace function public.promote_admin_save_place_facts(
  p_channel_id       uuid,
  p_links_allowed    boolean,
  p_member_count     integer,
  p_last_activity_at timestamptz,
  p_last_verified_at timestamptz,
  p_activity_note    text,
  p_topics           text[],
  p_reason           text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_note   text := nullif(btrim(coalesce(p_activity_note, '')), '');
  v_topics text[];
  v_bad    text;
  v_before jsonb;
  v_after  jsonb;
begin
  perform public.require_scope('platform');
  if not exists (select 1 from public.promotion_channels pc
                  where pc.id = p_channel_id and pc.approved_at is not null and pc.rejected_at is null) then
    raise exception 'NOT_FOUND: no such place';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why these facts changed';
  end if;
  if p_member_count is not null and p_member_count < 0 then
    raise exception 'VALIDATION_FAILED: a member count cannot be negative';
  end if;
  if p_last_activity_at is not null and p_last_activity_at > now() + interval '1 day' then
    raise exception 'VALIDATION_FAILED: last activity cannot be in the future';
  end if;
  if p_last_verified_at is not null and p_last_verified_at > now() + interval '1 day' then
    raise exception 'VALIDATION_FAILED: a check cannot be in the future';
  end if;
  if v_note is not null and length(v_note) > 300 then
    raise exception 'VALIDATION_FAILED: a note is at most 300 characters';
  end if;

  select coalesce(array_agg(distinct x.k order by x.k), '{}'::text[]) into v_topics
    from (select lower(btrim(t)) k from unnest(coalesce(p_topics, '{}'::text[])) t) x
   where x.k is not null and x.k <> '';
  if cardinality(v_topics) > 20 then
    raise exception 'VALIDATION_FAILED: a place has at most 20 topics';
  end if;
  select t into v_bad from unnest(v_topics) t
   where not exists (select 1 from public.demand_topic_concepts dc
                      where dc.key = t and dc.active and dc.kind <> 'generic')
   limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_FAILED: % is not a topic a place can be about', v_bad;
  end if;

  select jsonb_build_object(
           'links_allowed', pf.links_allowed, 'member_count', pf.member_count,
           'last_activity_at', pf.last_activity_at, 'last_verified_at', pf.last_verified_at,
           'activity_note', pf.activity_note,
           'topics', coalesce((select jsonb_agg(pt.concept_key order by pt.concept_key)
                                 from public.promotion_place_topics pt where pt.channel_id = p_channel_id), '[]'::jsonb))
    into v_before
    from (select 1) one
    left join public.promotion_place_facts pf on pf.channel_id = p_channel_id;

  v_after := jsonb_build_object(
    'links_allowed', p_links_allowed, 'member_count', p_member_count,
    'last_activity_at', p_last_activity_at, 'last_verified_at', p_last_verified_at,
    'activity_note', v_note, 'topics', to_jsonb(v_topics));

  -- Saving what is already there changes nothing and records nothing.
  if exists (select 1 from public.promotion_place_facts pf where pf.channel_id = p_channel_id)
     and v_before = v_after then
    return json_build_object('channel_id', p_channel_id, 'saved', false, 'unchanged', true);
  end if;

  insert into public.promotion_place_facts as pf
    (channel_id, links_allowed, member_count, last_activity_at, last_verified_at, activity_note, updated_by, updated_at)
  values (p_channel_id, p_links_allowed, p_member_count, p_last_activity_at, p_last_verified_at, v_note, v_uid, now())
  on conflict (channel_id) do update set
    links_allowed = excluded.links_allowed, member_count = excluded.member_count,
    last_activity_at = excluded.last_activity_at, last_verified_at = excluded.last_verified_at,
    activity_note = excluded.activity_note, updated_by = v_uid, updated_at = now();

  delete from public.promotion_place_topics pt
   where pt.channel_id = p_channel_id and not (pt.concept_key = any (v_topics));
  insert into public.promotion_place_topics (channel_id, concept_key)
  select p_channel_id, t from unnest(v_topics) t
  on conflict do nothing;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'promotion.place_facts_saved', 'promotion_channel', p_channel_id::text, v_reason,
          jsonb_build_object('before', v_before, 'after', v_after));

  return json_build_object('channel_id', p_channel_id, 'saved', true, 'unchanged', false);
end;
$$;

revoke all on function public.promote_admin_save_place_facts(uuid, boolean, integer, timestamptz, timestamptz, text, text[], text) from public, anon;
grant execute on function public.promote_admin_save_place_facts(uuid, boolean, integer, timestamptz, timestamptz, text, text[], text) to authenticated, service_role;

-- ── 6. Proof, in the chain ──────────────────────────────────────────────
do $proof$
declare
  v_raised text;
begin
  -- Signed out: refused before anything is read.
  begin
    perform public.promote_insights(gen_random_uuid());
  exception when others then v_raised := sqlerrm;
  end;
  if v_raised is null or v_raised not like 'UNAUTHENTICATED%' then
    raise exception '246: a signed-out caller was not refused (%)', coalesce(v_raised, 'no error');
  end if;

  -- The internal readers compile and run.
  perform * from public.promote_joiner_paths(gen_random_uuid());
  perform * from public.promote_pool_orders(gen_random_uuid());
  perform * from public.promote_healthy_joins(gen_random_uuid());

  -- Staff functions need the platform scope; a migration has none.
  v_raised := null;
  begin
    perform public.promote_admin_save_place_facts(gen_random_uuid(), true, 1, null, null, null, '{}', 'proof');
  exception when others then v_raised := sqlerrm;
  end;
  if v_raised is null or v_raised not like 'FORBIDDEN%' then
    raise exception '246: a place fact was written without the platform scope (%)', coalesce(v_raised, 'no error');
  end if;
  v_raised := null;
  begin
    perform public.promote_admin_place_facts();
  exception when others then v_raised := sqlerrm;
  end;
  if v_raised is null or v_raised not like 'FORBIDDEN%' then
    raise exception '246: place facts were listed without the platform scope (%)', coalesce(v_raised, 'no error');
  end if;

  -- Shipped off: the kill switch, and every audience explicit.
  if not exists (select 1 from public.feature_flags f
                  where f.key = 'enablePromoteInsights' and f.rollout = 'none' and not f.enabled
                    and f.parent_key = 'enablePromoteChannels'
                    and f.learner_enabled is false and f.mentor_enabled is false and f.anonymous_enabled is false) then
    raise exception '246: enablePromoteInsights is not shipped off';
  end if;

  -- No new table answers anybody directly.
  if exists (select 1 from pg_tables t where t.schemaname = 'public'
              and t.tablename in ('promotion_place_facts', 'promotion_place_topics', 'promotion_insight_settings')
              and not t.rowsecurity) then
    raise exception '246: a new table has RLS off';
  end if;
  if (select count(*) from public.promotion_insight_settings) <> 1 then
    raise exception '246: the settings row is missing';
  end if;
end $proof$;
