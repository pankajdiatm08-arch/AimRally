-- 292 — PRIVATE, AGGREGATE CAMPAIGN CREATOR REACH
--
-- A pool's creator can learn whether its public card is reaching the right
-- broad audience without being given a viewer list. This is deliberately not
-- a profile-discovery feature:
--
--   * a signed-in person's intentional detail-page open is counted at most once per
--     pool and UTC day;
--   * the raw ledger holds only the opaque account id needed for that
--     de-duplication, a broad role, and one approved category key — never a
--     name, username, title, free-text background, employer, institution,
--     IP address, user agent, or exact profile field;
--   * only the pool creator can obtain the aggregate;
--   * totals stay absent below ten distinct eligible people, and an audience
--     bucket is absent below five. Observations settle after fifteen minutes
--     and raw rows expire after thirty days.
--
-- The switch is global, like 291: a pool has a creator and visitors with
-- different active roles, so an audience-targeted flag would make the same
-- marketplace fact disagree between them. Listed overrides are deliberately
-- not enough to begin collecting this ledger.

insert into public.feature_flags (
  key, enabled, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableCampaignCreatorInsights',
  false,
  'Private campaign reach',
  'Let a learning-pool creator see privacy-protected aggregate unique detail-page opens from signed-in people: learner versus verified-partner mix and only platform-approved learning-track segments. It never reveals a viewer, profile, title, employer, school, free-text background, IP address or user agent. Global rollout only: listed, user and role controls are ignored. Counts appear only after a minimum sample, settle after a short delay, and are rounded down to five-person bands.',
  'growth', 'medium', 'beta',
  'none', false, false, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = excluded.learner_enabled,
  mentor_enabled = excluded.mentor_enabled,
  anonymous_enabled = excluded.anonymous_enabled,
  is_guardrail = excluded.is_guardrail,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

-- Not every live track is appropriate for an anonymous reach segment. This
-- independent, default-deny approval is intentionally narrower than a
-- vertical's discoverability: a track can be valid for discovery without
-- becoming a demographic label for a campaign creator.
alter table public.verticals
  add column creator_reach_eligible boolean not null default false;

comment on column public.verticals.creator_reach_eligible is
  'Platform-reviewed allowlist for exact learning-track segments that may appear in private campaign creator reach aggregates. Track visibility alone is not sufficient.';

-- These current, public tracks are specific enough to be useful but remain
-- subject to the aggregate privacy floors below. A future track (for example
-- JEE) stays absent until platform staff explicitly approve that exact key.
update public.verticals
   set creator_reach_eligible = key in ('bpsc', 'bhu_entrance', 'cuet', 'ssc', 'bank_po', 'sdet', 'fde')
 where key in ('bpsc', 'bhu_entrance', 'cuet', 'ssc', 'bank_po', 'sdet', 'fde');

create table public.campaign_creator_view_events (
  campaign_id     uuid not null references public.campaigns(id) on delete cascade,
  -- This opaque id is retained only so one person is counted once per day.
  -- It is never returned to a campaign creator and is deleted with the
  -- profile or by the thirty-day retention function below.
  viewer_id       uuid not null references public.profiles(id) on delete cascade,
  viewer_kind     text not null check (viewer_kind in ('learner', 'verified_mentor')),
  -- A snapshot of an approved exact learning-track segment key, never a title,
  -- interest text, study area, employer, institution, or biography.
  viewer_segment  text references public.verticals(key)
                on update restrict on delete set null,
  viewed_on       date not null default ((now() at time zone 'UTC')::date),
  created_at      timestamptz not null default now(),
  primary key (campaign_id, viewer_id, viewed_on)
);

comment on table public.campaign_creator_view_events is
  'Private, short-lived ledger for privacy-protected campaign creator reach. It stores only an opaque viewer id for daily de-duplication, an eligible role and an approved learning-track key. Creators never read rows.';

create index idx_campaign_creator_view_events_campaign_day
  on public.campaign_creator_view_events (campaign_id, viewed_on desc, viewer_id);

alter table public.campaign_creator_view_events enable row level security;

-- RLS is the first boundary; grants make the same boundary explicit to a
-- client that can inspect the schema. Both writes and reads go only through
-- the security-definer functions below.
revoke all on public.campaign_creator_view_events from public, anon, authenticated;

/**
 * Record a qualified public campaign-detail-page open.
 *
 * The caller supplies only the campaign id. The database derives every other
 * field, so neither role nor category can be forged by a browser. Ineligible
 * browser beacons return a quiet false result rather than exposing a campaign
 * state or interrupting navigation.
 */
create or replace function public.record_campaign_creator_view(p_campaign_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_campaign  public.campaigns%rowtype;
  v_kind      text;
  v_vertical  text;
  v_segment   text;
  v_inserted  int := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- This is intentionally a platform-wide marketplace fact. A named-user
  -- trial or an active-role audience must not make collection asymmetric.
  if not exists (
    select 1
      from public.feature_flags f
     where f.key = 'enableCampaignCreatorInsights'
       and f.rollout = 'all'
       and f.enabled
       and f.parent_key is null
  ) then
    return json_build_object('recorded', false, 'reason', 'disabled');
  end if;

  -- Only discovery-eligible pools qualify: public, still gathering/open to
  -- partners, not past their deadline, and in an enabled track. A direct URL,
  -- crawler, stale card, private pool or dormant track therefore adds nothing.
  select c.* into v_campaign
    from public.campaigns c
    join public.verticals v
      on v.key = c.vertical_key and v.enabled
   where c.id = p_campaign_id
     and c.visibility = 'public'
     and c.status in ('gathering_learners', 'open_to_mentors')
     and c.expires_at > now();
  if not found then
    return json_build_object('recorded', false, 'reason', 'not_public_or_open');
  end if;

  -- A creator, someone already committed, or the selected partner is not an
  -- audience member. Recheck the chosen-offer row too so the rule holds even
  -- during a transition to the legacy mentor_id representation.
  if v_uid = v_campaign.originator_id then
    return json_build_object('recorded', false, 'reason', 'organiser');
  end if;
  if v_uid = v_campaign.mentor_id
     or exists (
       select 1 from public.campaign_members cm
        where cm.campaign_id = v_campaign.id and cm.user_id = v_uid
     ) then
    return json_build_object('recorded', false, 'reason', 'already_committed');
  end if;
  if exists (
    select 1 from public.campaign_partner_offers o
     where o.campaign_id = v_campaign.id
       and o.partner_id = v_uid
       and o.status = 'chosen'
  ) then
    return json_build_object('recorded', false, 'reason', 'assigned_partner');
  end if;
  if exists (
    select 1 from public.profiles p
     where p.id = v_uid and p.is_internal
  ) then
    return json_build_object('recorded', false, 'reason', 'internal');
  end if;
  if public.is_blocked_between(v_uid, v_campaign.originator_id) then
    return json_build_object('recorded', false, 'reason', 'blocked');
  end if;

  -- A live verified partner takes precedence for dual-role people. A title
  -- alone is insufficient: at least one non-revoked credential is required.
  if exists (
    select 1
      from public.role_memberships rm
      join public.mentor_profiles mp
        on mp.user_id = rm.user_id and mp.verified_title is not null
      join public.mentor_credentials mc
        on mc.user_id = rm.user_id and mc.revoked_at is null
     where rm.user_id = v_uid
       and rm.role = 'mentor'
       and rm.status = 'active'
  ) then
    v_kind := 'verified_mentor';

    -- The lowest-sort live credential is a deterministic source. Its exact
    -- vertical key is retained only when that public track is explicitly
    -- approved for reach; the credential title itself is never read/output.
    select v.key into v_segment
      from public.mentor_credentials mc
      join public.verticals v
        on v.key = mc.domain
       and v.enabled
       and v.creator_reach_eligible
     where mc.user_id = v_uid
       and mc.revoked_at is null
     order by v.sort_order, v.key
     limit 1;
  elsif exists (
    select 1 from public.role_memberships rm
     where rm.user_id = v_uid
       and rm.role = 'learner'
       and rm.status = 'active'
  ) then
    v_kind := 'learner';

    -- Current focus wins. Only when it is absent do we fall back to the
    -- highest-priority curated interest. Free-text `area_of_study`, goal and
    -- background fields are deliberately never read here.
    select lp.primary_vertical_key into v_vertical
      from public.learner_profiles lp
     where lp.user_id = v_uid;
    if v_vertical is null then
      select li.vertical_key into v_vertical
        from public.learner_interests li
       where li.user_id = v_uid
       order by li.priority desc, li.created_at, li.vertical_key
       limit 1;
    end if;

    select v.key into v_segment
      from public.verticals v
     where v.key = v_vertical
       and v.enabled
       and v.creator_reach_eligible;
  else
    return json_build_object('recorded', false, 'reason', 'eligible_role_required');
  end if;

  insert into public.campaign_creator_view_events (
    campaign_id, viewer_id, viewer_kind, viewer_segment, viewed_on
  ) values (
    v_campaign.id, v_uid, v_kind, v_segment, (now() at time zone 'UTC')::date
  )
  on conflict (campaign_id, viewer_id, viewed_on) do nothing;
  get diagnostics v_inserted = row_count;

  return json_build_object(
    'recorded', v_inserted = 1,
    'reason', case when v_inserted = 1 then null else 'duplicate' end
  );
end;
$$;

comment on function public.record_campaign_creator_view(uuid) is
  '292. Authenticated campaign-detail-page-open beacon. Globally gated, derives only an eligible role and approved exact learning-track segment from server-side records, excludes organisers/members/assigned partners/internal staff/blocked pairs, and records once per campaign/viewer/UTC day.';

/**
 * Return a creator-only, privacy-thresholded 30-day view.
 *
 * A viewer is represented by their most recent delayed ledger row in the
 * window, so repeat daily opens remain one unique person. The same current
 * exclusion checks run again here: a person who joins after opening no longer
 * appears in the audience aggregate.
 */
create or replace function public.campaign_creator_reach(p_campaign_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_campaign   public.campaigns%rowtype;
  v_total      bigint := 0;
  v_kinds      json := '[]'::json;
  v_segments   json := '[]'::json;
  v_cutoff     timestamptz := now() - interval '15 minutes';
  v_updated_at timestamptz;
  v_reported_total bigint := 0;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if not exists (
    select 1
      from public.feature_flags f
     where f.key = 'enableCampaignCreatorInsights'
       and f.rollout = 'all'
       and f.enabled
       and f.parent_key is null
  ) then
    raise exception 'FEATURE_DISABLED';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;
  if v_campaign.originator_id <> v_uid then
    raise exception 'FORBIDDEN: only this campaign''s creator sees its reach';
  end if;

  -- This is a completed 15-minute boundary at or before the observation
  -- cutoff, never a claim that data newer than the delayed ledger is shown.
  v_updated_at := date_trunc('minute', v_cutoff)
                  - (extract(minute from v_cutoff)::int % 15) * interval '1 minute';

  with visible as (
    select distinct on (e.viewer_id)
      e.viewer_id, e.viewer_kind, e.viewer_segment
    from public.campaign_creator_view_events e
    join public.profiles p
      on p.id = e.viewer_id and not p.is_internal
   where e.campaign_id = v_campaign.id
     and e.viewed_on >= ((now() at time zone 'UTC')::date - 29)
     and e.created_at <= v_cutoff
     and e.viewer_id <> v_campaign.originator_id
     and not public.is_blocked_between(e.viewer_id, v_campaign.originator_id)
     and (v_campaign.mentor_id is null or e.viewer_id <> v_campaign.mentor_id)
     and not exists (
       select 1 from public.campaign_members cm
        where cm.campaign_id = v_campaign.id and cm.user_id = e.viewer_id
     )
     and not exists (
       select 1 from public.campaign_partner_offers o
        where o.campaign_id = v_campaign.id
          and o.partner_id = e.viewer_id
          and o.status = 'chosen'
     )
   order by e.viewer_id, e.created_at desc, e.viewed_on desc
  )
  select count(*)::bigint into v_total from visible;

  -- Never reveal even the total until it clears the minimum cohort. Empty
  -- arrays rather than "less than five" buckets preserve that boundary.
  if v_total < 10 then
    return json_build_object(
      'sampleReady', false,
      'uniqueViews', null,
      'viewerKinds', '[]'::json,
      'segments', '[]'::json,
      'updatedAt', to_char(v_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
    );
  end if;

  -- Round all released counts down to five-person bands. The raw total and
  -- bucket counts still gate release, but never leave this function.
  v_reported_total := v_total - mod(v_total, 5);

  with visible as (
    select distinct on (e.viewer_id)
      e.viewer_id, e.viewer_kind, e.viewer_segment
    from public.campaign_creator_view_events e
    join public.profiles p
      on p.id = e.viewer_id and not p.is_internal
   where e.campaign_id = v_campaign.id
     and e.viewed_on >= ((now() at time zone 'UTC')::date - 29)
     and e.created_at <= v_cutoff
     and e.viewer_id <> v_campaign.originator_id
     and not public.is_blocked_between(e.viewer_id, v_campaign.originator_id)
     and (v_campaign.mentor_id is null or e.viewer_id <> v_campaign.mentor_id)
     and not exists (
       select 1 from public.campaign_members cm
        where cm.campaign_id = v_campaign.id and cm.user_id = e.viewer_id
     )
     and not exists (
       select 1 from public.campaign_partner_offers o
        where o.campaign_id = v_campaign.id
          and o.partner_id = e.viewer_id
          and o.status = 'chosen'
     )
   order by e.viewer_id, e.created_at desc, e.viewed_on desc
  )
  select coalesce(json_agg(
           json_build_object('key', x.key, 'count', x.count)
           order by x.count desc, x.key
         ), '[]'::json)
    into v_kinds
    from (
      select viewer_kind as key,
             count(*)::bigint - mod(count(*)::bigint, 5) as count
        from visible
       group by viewer_kind
      having count(*) >= 5
    ) x;

  with visible as (
    select distinct on (e.viewer_id)
      e.viewer_id, e.viewer_kind, e.viewer_segment
    from public.campaign_creator_view_events e
    join public.profiles p
      on p.id = e.viewer_id and not p.is_internal
   where e.campaign_id = v_campaign.id
     and e.viewed_on >= ((now() at time zone 'UTC')::date - 29)
     and e.created_at <= v_cutoff
     and e.viewer_id <> v_campaign.originator_id
     and not public.is_blocked_between(e.viewer_id, v_campaign.originator_id)
     and (v_campaign.mentor_id is null or e.viewer_id <> v_campaign.mentor_id)
     and not exists (
       select 1 from public.campaign_members cm
        where cm.campaign_id = v_campaign.id and cm.user_id = e.viewer_id
     )
     and not exists (
       select 1 from public.campaign_partner_offers o
        where o.campaign_id = v_campaign.id
          and o.partner_id = e.viewer_id
          and o.status = 'chosen'
     )
   order by e.viewer_id, e.created_at desc, e.viewed_on desc
  )
  select coalesce(json_agg(
           json_build_object('key', x.key, 'label', x.label, 'count', x.count)
           order by x.count desc, x.label, x.key
         ), '[]'::json)
    into v_segments
    from (
      select
        e.viewer_kind || ':' || e.viewer_segment as key,
        case e.viewer_kind
          when 'learner' then 'Preparing for ' || v.label
          when 'verified_mentor' then 'Verified ' || v.label || ' mentor'
        end as label,
        count(*)::bigint - mod(count(*)::bigint, 5) as count
        from visible e
        join public.verticals v
          on v.key = e.viewer_segment
         and v.enabled
         and v.creator_reach_eligible
       group by e.viewer_kind, e.viewer_segment, v.label
      having count(*) >= 5
    ) x;

  return json_build_object(
    'sampleReady', true,
    'uniqueViews', v_reported_total,
    'viewerKinds', v_kinds,
    'segments', v_segments,
    'updatedAt', to_char(v_updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
  );
end;
$$;

comment on function public.campaign_creator_reach(uuid) is
  '292. Creator-only privacy-protected 30-day campaign reach: delayed, five-person-band unique totals after ten eligible viewers; role and exact approved learning-track segment buckets only after five; no raw event, viewer identity or timestamp.';

-- The taxonomy authoring flow remains the owner of labels, sort order and
-- track visibility. This narrow writer changes only the separate privacy
-- allowlist and always leaves an auditable reason.
create or replace function public.admin_set_vertical_creator_reach_eligible(
  p_key      text,
  p_eligible boolean,
  p_reason   text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flag_on boolean;
  v_key text := lower(btrim(coalesce(p_key, '')));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_vertical public.verticals%rowtype;
  v_before jsonb;
  v_after jsonb;
begin
  perform public.require_scope('platform');

  select true into v_flag_on
    from public.feature_flags f
   where f.key = 'enableAdminManagedTaxonomy'
     and f.enabled
     and f.rollout = 'all'
     and f.parent_key is null;
  if not coalesce(v_flag_on, false) then
    raise exception 'FEATURE_DISABLED';
  end if;

  if length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;
  if length(v_reason) > 500
     or v_key !~ '^[a-z][a-z0-9_]{2,39}$'
     or p_eligible is null then
    raise exception 'VALIDATION_FAILED';
  end if;

  select * into v_vertical
    from public.verticals
   where key = v_key
   for update;
  if not found then
    raise exception 'NOT_FOUND: no such learning track';
  end if;

  v_before := jsonb_build_object('creatorReachEligible', v_vertical.creator_reach_eligible);
  update public.verticals
     set creator_reach_eligible = p_eligible
   where key = v_key;
  v_after := jsonb_build_object('creatorReachEligible', p_eligible);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (
    auth.uid(), 'admin', 'vertical.creator_reach_eligibility_set',
    'vertical', v_key, v_reason,
    jsonb_build_object('before', v_before, 'after', v_after)
  );

  return jsonb_build_object('key', v_key, 'creatorReachEligible', p_eligible);
end;
$$;

comment on function public.admin_set_vertical_creator_reach_eligible(text, boolean, text) is
  'Platform scope and globally enabled enableAdminManagedTaxonomy. Changes only a learning-track privacy allowlist value, with an audit reason. Returns {key,creatorReachEligible}.';

/** Purge the short-lived de-duplication ledger. */
create or replace function public.purge_campaign_creator_view_events()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int := 0;
begin
  if not public.has_scope('platform')
     and coalesce(auth.jwt()->>'role', '') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  delete from public.campaign_creator_view_events
   where created_at < now() - interval '30 days';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.purge_campaign_creator_view_events() is
  '292. Service-role or platform-only thirty-day retention for the private campaign-reach de-duplication ledger.';

-- Supabase grants execute to PUBLIC by default for new functions. Name anon
-- explicitly, then give the two user-facing RPCs only to signed-in callers.
revoke all on function public.record_campaign_creator_view(uuid) from public, anon;
grant execute on function public.record_campaign_creator_view(uuid) to authenticated;
revoke all on function public.campaign_creator_reach(uuid) from public, anon;
grant execute on function public.campaign_creator_reach(uuid) to authenticated;
revoke all on function public.purge_campaign_creator_view_events() from public, anon;
grant execute on function public.purge_campaign_creator_view_events() to authenticated, service_role;
revoke all on function public.admin_set_vertical_creator_reach_eligible(text, boolean, text) from public, anon;
grant execute on function public.admin_set_vertical_creator_reach_eligible(text, boolean, text) to authenticated, service_role;
