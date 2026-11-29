-- 291 — QUALIFIED MENTORS HEAR WHEN A LEARNING POOL BECOMES VIABLE
--
-- A learning pool can reach its learner floor while the right verified
-- mentor never happens to open the demand dashboard.  This is an OPTIONAL,
-- in-product opportunity alert, not an invitation and not a new recruitment
-- workflow:
--
--   * it is created only by the exact `gathering_learners -> open_to_mentors`
--     transition, never by a periodic scan of old pools;
--   * it uses the existing notification_log with `channel = 'in_app'`, so it
--     cannot send an email or WhatsApp;
--   * the notification contains only the pool title and aggregate learner
--     count — never a learner, organiser, email, phone, or member id;
--   * the existing pool page / offer-or-accept RPC rechecks the live pool
--     state when the mentor clicks.  This trigger does not invent a second
--     acceptance door.
--
-- The feature switch is deliberately PLATFORM-WIDE.  A pool has a learner
-- side and a mentor side, and resolving it through the learner whose join
-- happened to open the pool would make a mentor rollout silently disappear.
-- `parent_key is null` makes a future accidental parent fail closed rather
-- than pretending a partially-resolved chain is global.

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableQualifiedPoolMentorAlerts',
  'Alert qualified mentors when a learning pool is ready',
  'When a public learning pool reaches its learner floor, show a small, in-app-only opportunity alert to a capped set of eligible verified mentors. It never sends email or WhatsApp, reveals no learner identity or contact detail, and the pool page rechecks eligibility before a mentor can offer or accept.',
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

/**
 * Queue the in-product alerts while the status transition is still atomic.
 *
 * A mentor receives at most:
 *   - one `qualified_pool_available` row for this campaign forever (the
 *     notification_log uniqueness key), and
 *   - one such opportunity across all pools in each rolling 24-hour window.
 *
 * At most twelve mentors receive a given pool.  The candidate scan looks at
 * forty-eight people so a concurrent claim, a newly filled capacity, or a
 * just-changed preference does not make a small transient race exhaust the
 * pool's whole send budget.  `FOR UPDATE SKIP LOCKED` serializes the
 * per-mentor cooldown without waiting behind an unrelated mentor edit: a
 * skipped mentor is simply not alerted for this optional event.
 *
 * Optional work must never make the learner's committed join fail.  Every
 * query and insert is contained in an exception boundary; an outage writes a
 * warning and leaves the campaign transition intact.
 */
create or replace function public.alert_qualified_mentors_when_pool_opens()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_feature_on          boolean := false;
  v_preference_allows   boolean;
  v_candidate           record;
  v_members             integer := 0;
  v_sent                integer := 0;
  v_inserted            integer := 0;
begin
  -- Exact transition only.  A mentor withdrawal may reopen a pool later;
  -- that is not a new learner-floor event and must not restart alerting.
  if old.status is distinct from 'gathering_learners'
     or new.status is distinct from 'open_to_mentors'
     or new.mentor_id is not null
     or new.expires_at <= now()
     or coalesce(new.visibility, 'public') <> 'public' then
    return new;
  end if;

  begin
    -- Global root semantics, not the active role of the learner whose join
    -- caused this transition.  Listed/override states are intentionally not
    -- enough to generate a marketplace-wide alert batch.
    select true into v_feature_on
      from public.feature_flags f
     where f.key = 'enableQualifiedPoolMentorAlerts'
       and f.enabled
       and f.rollout = 'all'
       and f.parent_key is null;
    if not coalesce(v_feature_on, false) then
      return new;
    end if;

    -- A dormant track must not suddenly generate supply demand.  This also
    -- makes an old pool harmless if staff later pauses its track.
    if not exists (
      select 1 from public.verticals v
       where v.key = new.vertical_key and v.enabled
    ) then
      return new;
    end if;

    select count(*)::integer into v_members
      from public.campaign_members cm
     where cm.campaign_id = new.id;

    /*
     * Candidate eligibility uses the same `pool_partner_refusal` authority
     * as offer/accept: active mentor role, verified title, no publishing
     * restriction, and a credential in this pool's own track (with general
     * retaining its existing exception).  Capacity is advisory at this
     * stage — no schedule exists yet — but we avoid waking people already
     * at their enforceable active-session limit.  The actual session write
     * still rechecks `enforce_commitment_limits` later.
     */
    for v_candidate in
      select mp.user_id
        from public.mentor_profiles mp
        join public.role_memberships rm
          on rm.user_id = mp.user_id
         and rm.role = 'mentor'
         and rm.status = 'active'
       where public.pool_partner_refusal(mp.user_id, new.vertical_key) is null
         -- A mentor cannot teach a pool they are already in as a learner.
         and mp.user_id <> new.originator_id
         and not exists (
           select 1 from public.campaign_members cm
            where cm.campaign_id = new.id and cm.user_id = mp.user_id
         )
         and not exists (
           select 1 from public.campaign_partner_offers o
            where o.campaign_id = new.id and o.partner_id = mp.user_id and o.status = 'open'
         )
         -- Keep blocked people apart without revealing who blocked whom.
         and not public.is_blocked_between(mp.user_id, new.originator_id)
         and not exists (
           select 1 from public.campaign_members cm
            where cm.campaign_id = new.id
              and public.is_blocked_between(mp.user_id, cm.user_id)
         )
         and (
           select count(*) from public.sessions s
            where s.mentor_id = mp.user_id
              and s.status in ('scheduled', 'confirmed', 'live')
         ) < public.concurrent_limit(mp.user_id)
         and not exists (
           select 1 from public.notification_log n
            where n.user_id = mp.user_id
              and n.event_type = 'qualified_pool_available'
              and n.created_at > now() - interval '24 hours'
         )
       order by
         coalesce((
           select max(n.created_at) from public.notification_log n
            where n.user_id = mp.user_id and n.event_type = 'qualified_pool_available'
         ), to_timestamp(0)),
         (
           select count(*) from public.sessions s
            where s.mentor_id = mp.user_id
              and s.status in ('scheduled', 'confirmed', 'live')
         ),
         coalesce(mp.sessions_completed, 0) desc,
         mp.user_id
       limit 48
    loop
      exit when v_sent >= 12;

      begin
        -- Do not block the transition on a mentor profile currently being
        -- edited or claimed by another simultaneous pool-opening alert.
        perform 1 from public.mentor_profiles mp
         where mp.user_id = v_candidate.user_id
         for update skip locked;
        if not found then
          continue;
        end if;

        -- Recheck the mutable facts after the nonblocking per-mentor lock.
        if public.pool_partner_refusal(v_candidate.user_id, new.vertical_key) is not null
           or v_candidate.user_id = new.originator_id
           or exists (
             select 1 from public.campaign_members cm
              where cm.campaign_id = new.id and cm.user_id = v_candidate.user_id
           )
           or exists (
             select 1 from public.campaign_partner_offers o
              where o.campaign_id = new.id and o.partner_id = v_candidate.user_id and o.status = 'open'
           )
           or public.is_blocked_between(v_candidate.user_id, new.originator_id)
           or exists (
             select 1 from public.campaign_members cm
              where cm.campaign_id = new.id
                and public.is_blocked_between(v_candidate.user_id, cm.user_id)
           )
           or (
             select count(*) from public.sessions s
              where s.mentor_id = v_candidate.user_id
                and s.status in ('scheduled', 'confirmed', 'live')
           ) >= public.concurrent_limit(v_candidate.user_id)
           or exists (
             select 1 from public.notification_log n
              where n.user_id = v_candidate.user_id
                and n.event_type = 'qualified_pool_available'
                and n.created_at > now() - interval '24 hours'
           ) then
          continue;
        end if;

        -- It is a feed opportunity, never a transactional commitment: the
        -- global optional master, the mentor's feed consent, and their
        -- personal optional-notification pause all apply.  No preferences
        -- row means no consent, matching the application notification service.
        if not public.flag_on_for_recipient(
          'enableOptionalNotifications', v_candidate.user_id, 'mentor'
        ) then
          continue;
        end if;
        select coalesce(np.feed_opt_in, false) and not coalesce(np.optional_paused, false)
          into v_preference_allows
          from public.notification_preferences np
         where np.user_id = v_candidate.user_id;
        if coalesce(v_preference_allows, false) is not true then
          continue;
        end if;

        -- Existing in-app mechanism, intentionally direct: `notify()`
        -- resolves email/WhatsApp and must never be used for this alert.
        -- The payload is aggregate-only by construction.
        insert into public.notification_log (
          user_id, event_type, entity_id, channel, status, payload, sent_at
        ) values (
          v_candidate.user_id,
          'qualified_pool_available',
          new.id::text,
          'in_app',
          'sent',
          jsonb_build_object(
            'campaignTitle', new.title,
            'learnerCount', v_members,
            'floorLearners', new.floor_learners
          ),
          now()
        )
        on conflict (user_id, event_type, entity_id) do nothing;
        get diagnostics v_inserted = row_count;

        if v_inserted > 0 then
          v_sent := v_sent + 1;
        end if;
      exception when others then
        -- A notification problem is never allowed to undo a learner join or
        -- the campaign's real viability transition.  This sub-block rolls
        -- back only the failed candidate's optional work.
        raise warning 'qualified pool mentor alert skipped for campaign %: %', new.id, sqlerrm;
      end;
    end loop;
  exception when others then
    raise warning 'qualified pool mentor alerts skipped for campaign %: %', new.id, sqlerrm;
  end;

  return new;
end;
$$;

comment on function public.alert_qualified_mentors_when_pool_opens() is
  '291: optional in-app-only alert on the exact learner-floor transition. Globally gated by enableQualifiedPoolMentorAlerts; caps one mentor per pool, one pool per mentor per rolling 24 hours, and twelve recipients per pool. Never exposes learner identity or contact information.';

drop trigger if exists trg_campaign_qualified_mentor_alerts on public.campaigns;
create trigger trg_campaign_qualified_mentor_alerts
  after update of status on public.campaigns
  for each row execute function public.alert_qualified_mentors_when_pool_opens();

-- The trigger is the only writer; a browser must not call it directly.
revoke all on function public.alert_qualified_mentors_when_pool_opens() from public, anon, authenticated;

do $proof$
declare
  v_flag record;
  v_src  text;
begin
  select rollout, enabled, learner_enabled, mentor_enabled, anonymous_enabled,
         is_connected, is_guardrail, parent_key
    into v_flag
    from public.feature_flags
   where key = 'enableQualifiedPoolMentorAlerts';
  if not found then
    raise exception '291: enableQualifiedPoolMentorAlerts was not created';
  end if;
  if v_flag.rollout <> 'none' or v_flag.enabled then
    raise exception '291: qualified mentor alerts must ship OFF (rollout %, enabled %)',
      v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is distinct from false
     or v_flag.mentor_enabled is distinct from false
     or v_flag.anonymous_enabled is distinct from false
     or not v_flag.is_connected
     or v_flag.is_guardrail
     or v_flag.parent_key is not null then
    raise exception '291: qualified mentor alert flag metadata is not fail-closed/global-root';
  end if;

  select pg_get_functiondef('public.alert_qualified_mentors_when_pool_opens()'::regprocedure)
    into v_src;
  if position('qualified_pool_available' in v_src) = 0
     or position('channel, status, payload, sent_at' in v_src) = 0
     or position('in_app' in v_src) = 0
     or position('enableQualifiedPoolMentorAlerts' in v_src) = 0
     or position('enableOptionalNotifications' in v_src) = 0
     or position('pool_partner_refusal' in v_src) = 0
     or position('skip locked' in lower(v_src)) = 0 then
    raise exception '291: alert trigger is missing its in-app, consent, eligibility, or nonblocking guard';
  end if;
end $proof$;
