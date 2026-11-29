-- ═══════════════════════════════════════════════════════════════════════
--  128 — RELIABILITY WITH A DENOMINATOR, AND CATCHING A GHOST EARLY
-- ═══════════════════════════════════════════════════════════════════════
--
--  PART A  a reliability figure, because publishing a numerator alone is
--          both unfair and uninformative
--  PART B  a reconfirmation ladder, so a mentor going quiet is a SIGNAL
--          24 hours out rather than a discovery 15 minutes after the
--          class should have started
--
--  Both flag-gated and both OFF. A public profile changing content and a
--  new obligation on mentors are exactly the things that should not
--  switch themselves on by being deployed.
-- ═══════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════
--  PART A — "2 ABANDONED CLASSES" OUT OF WHAT?
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THE PROFILE SHIPS A NUMERATOR WITH NO DENOMINATOR.
--
--      /mentors/[id] renders "2 abandoned classes — worth weighing before
--      you commit" for a mentor who has taught 3 classes AND for one who
--      has taught 200. Those are completely different people and they get
--      the identical sentence.
--
--      That cuts both ways and both are bad:
--        · unfair to the reliable mentor, whose 2-in-200 reads as 2-in-3
--        · uninformative to the learner, who cannot tell them apart
--
--      `reliability` appears NOWHERE in this codebase. There has never
--      been a delivered-out-of-committed figure.
--
--  WHAT COUNTS, AND WHAT DELIBERATELY DOES NOT:
--
--    delivered  = sessions with status 'completed'
--    ghosted    = sessions with status 'mentor_no_show'
--
--    · `not_held` is EXCLUDED. Nobody came; 015 already declines to blame
--      the mentor for that and so does this.
--    · `cancelled` is EXCLUDED. Cancelling with notice is the RESPONSIBLE
--      act — it is what we want instead of a ghost — and counting it as
--      unreliability would push a mentor who cannot make it towards
--      silence. Churn is already handled by the two-reschedule cap and
--      `late_reschedule_count` feeding ranking.
--
--  ⚠️  COUNTED FROM `sessions`, NOT FROM THE COUNTERS. `sessions_completed`
--      and `abandonment_flags` are maintained by different code paths and
--      can drift apart; a ratio built from two drifting counters can
--      exceed 100% or go negative. One source, one query.
--
--  ⚠️  THE RATIO IS WITHHELD BELOW A MINIMUM — THE GHOST COUNT IS NOT.
--
--      "1 of 1 delivered" is noise, so the percentage waits for a real
--      denominator, mirroring how `rating_avg` waits for 5 ratings. But
--      suppressing the ABANDONMENT COUNT while the sample is small would
--      hide a first ghost behind "not enough data", which is precisely
--      when a learner most needs to see it. So: the count always shows,
--      the ratio shows once it means something.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.mentor_reliability(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_min_sessions constant int := 5;
  v_delivered int;
  v_ghosted   int;
  v_committed int;
begin
  select
    count(*) filter (where status = 'completed'),
    count(*) filter (where status = 'mentor_no_show')
    into v_delivered, v_ghosted
  from public.sessions
  where mentor_id = p_user_id;

  v_committed := coalesce(v_delivered, 0) + coalesce(v_ghosted, 0);

  return json_build_object(
    'delivered',  coalesce(v_delivered, 0),
    'ghosted',    coalesce(v_ghosted, 0),
    'committed',  v_committed,
    'visible',    v_committed >= v_min_sessions,
    'min_sessions', v_min_sessions,
    -- Integer basis points, never a float. 47 of 48 → 9791.
    'reliability_bps', case
      when v_committed >= v_min_sessions
        then (coalesce(v_delivered, 0)::bigint * 10000 / v_committed)::int
      else null end
  );
end;
$$;

comment on function public.mentor_reliability(uuid) is
  'Delivered out of committed for a mentor. Excludes not_held (nobody came) and '
  'cancelled (cancelling with notice is the responsible act). The RATIO is '
  'withheld below min_sessions; the ghost COUNT never is — see migration 128.';


-- Re-declared to carry the reliability block. Everything else is byte-for
-- byte 012, including the rating threshold and the two null-returns.
create or replace function public.get_public_mentor(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_min_ratings constant int := 5;
  v_profile     record;
  v_links       json;
  v_reliability json;
begin
  select p.id, p.full_name, m.verified_title, m.domain, m.bio,
         m.sessions_completed, m.learners_taught,
         m.rating_avg, m.rating_count, m.abandonment_flags
    into v_profile
  from public.mentor_profiles m
  join public.profiles p on p.id = m.user_id
  where m.user_id = p_user_id
    and m.verified_title is not null;

  if not found then
    return null;
  end if;

  if not public.is_verified_mentor(p_user_id) then
    return null;
  end if;

  select coalesce(json_agg(json_build_object(
           'platform', l.platform,
           'url',      l.url,
           'hostname', l.hostname
         ) order by l.platform), '[]'::json)
    into v_links
  from public.mentor_profile_links l
  where l.user_id = p_user_id and l.status = 'approved';

  -- Computed here rather than in the caller, for the same reason the
  -- rating average is: a number that never leaves Postgres when the flag
  -- is off cannot be leaked by a caller that forgets to check.
  if public.flag_on_for_me('enableMentorReliabilityStat') then
    v_reliability := public.mentor_reliability(p_user_id);
  else
    v_reliability := null;
  end if;

  return json_build_object(
    'user_id',            v_profile.id,
    'full_name',          v_profile.full_name,
    'verified_title',     v_profile.verified_title,
    'domain',             v_profile.domain,
    'bio',                v_profile.bio,
    'sessions_completed', v_profile.sessions_completed,
    'learners_taught',    v_profile.learners_taught,
    'rating_count',       v_profile.rating_count,
    'rating_avg',         case when v_profile.rating_count >= v_min_ratings
                               then v_profile.rating_avg else null end,
    'rating_visible',     v_profile.rating_count >= v_min_ratings,
    'min_ratings',        v_min_ratings,
    -- Shown, never hidden, whatever the reliability flag says. This is the
    -- 012 guarantee and 128 does not weaken it.
    'abandonment_flags',  v_profile.abandonment_flags,
    'reliability',        v_reliability,
    'links',              v_links
  );
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  PART B — A MENTOR GOING QUIET SHOULD BE A SIGNAL, NOT A SURPRISE
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  TODAY THE PLATFORM LEARNS ABOUT A GHOST 15 MINUTES AFTER THE CLASS
--      SHOULD HAVE STARTED.
--
--      `detect_session_outcomes` looks for `mentor_joined_at is null`
--      after a grace period. It is accurate, it refunds correctly, and it
--      is far too late to do anything useful: the learners are already
--      sitting in an empty room. A refund does not give a BPSC candidate
--      back the evening before mains.
--
--      The fix is not better detection, it is EARLIER detection. Ask the
--      mentor to reconfirm at T-24h and T-2h. Silence at T-24h is not yet
--      a failure — it is a day of warning, which is enough time to find
--      cover or to tell learners honestly while they can still replan.
--
--  ⚠️  LEARNERS ARE NOT NOTIFIED BY THIS, DELIBERATELY.
--
--      "Your mentor has not confirmed yet" manufactures anxiety about
--      something that has not gone wrong and usually will not. It would
--      cost more credibility than it saves. At-risk goes to the MENTOR
--      (a nudge) and to ADMIN (a queue). Learners hear from us when there
--      is an actual decision for them to make — a substitute to accept,
--      or a refund.
--
--  ⚠️  THIS TABLE ONLY MARKS. It sends nothing. Notification delivery is
--      TypeScript (`notify()` / `notifyAll()`), driven from the cron
--      route — no migration in this codebase writes notification_log, and
--      this one does not start.
-- ═══════════════════════════════════════════════════════════════════════

create table public.session_reconfirmations (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.sessions(id) on delete cascade,

  -- Two rungs. 't24' buys a day to act; 't2' catches the mentor who
  -- confirmed yesterday and has since gone quiet.
  stage         text not null check (stage in ('t24','t2')),

  due_at        timestamptz not null,
  confirmed_at  timestamptz,
  confirmed_by  uuid references public.profiles(id),

  -- Set by the sweep when due_at passes unconfirmed. Nullable rather than
  -- a boolean so the moment is recorded, not just the fact.
  at_risk_at    timestamptz,
  notified_at   timestamptz,

  created_at    timestamptz not null default now(),

  -- One rung per session per stage. This is also the idempotency key for
  -- the sweep, which is safe to run as often as you like.
  unique (session_id, stage)
);

create index session_reconfirmations_due
  on public.session_reconfirmations (due_at)
  where confirmed_at is null;

create index session_reconfirmations_at_risk
  on public.session_reconfirmations (at_risk_at)
  where at_risk_at is not null;

alter table public.session_reconfirmations enable row level security;

-- The mentor running the class sees their own rungs. Learners do not: this
-- is operational state about somebody else's reliability, and exposing it
-- is the anxiety problem described above.
create policy session_reconfirmations_mentor_read
  on public.session_reconfirmations for select
  using (exists (
    select 1 from public.sessions s
     where s.id = session_id and s.mentor_id = auth.uid()
  ));

-- ⚠️  `is_admin()`, not a scope. There is no 'operations' scope — 023
--     defines exactly four (verification, finance, safety, platform) and
--     inventing a fifth here would have created a policy no admin could
--     ever satisfy, silently hiding the at-risk queue from everybody.
--     /admin/queue itself gates on requireAdmin() for the same reason:
--     an at-risk class is not a money, safety or release decision.
create policy session_reconfirmations_admin_read
  on public.session_reconfirmations for select
  using (public.is_admin());

comment on table public.session_reconfirmations is
  'T-24h and T-2h reconfirmation rungs. Marks at-risk only; notification is '
  'TypeScript-side from the cron route. Learners deliberately cannot read it.';


-- ── The mentor confirms ───────────────────────────────────────────────
create or replace function public.confirm_session_delivery(
  p_session_id uuid,
  p_stage      text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_count   int;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  -- Only the person who would be ghosting can un-ghost themselves. A
  -- co-mentor confirming on the lead's behalf would defeat the point.
  if v_session.mentor_id <> v_uid then
    raise exception 'FORBIDDEN: only the mentor running this class may confirm it';
  end if;

  if v_session.status not in ('scheduled','confirmed') then
    raise exception 'INVALID_TRANSITION: this class is not awaiting delivery';
  end if;

  -- No stage given → confirm every outstanding rung. A mentor pressing
  -- "yes I am running this" means both, and making them press twice is
  -- how you get a half-confirmed session.
  update public.session_reconfirmations
     set confirmed_at = now(),
         confirmed_by = v_uid,
         -- Confirming clears at-risk: they answered.
         at_risk_at = null
   where session_id = p_session_id
     and confirmed_at is null
     and (p_stage is null or stage = p_stage);

  get diagnostics v_count = row_count;

  if v_count > 0 then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (v_uid, 'mentor', 'session.reconfirmed', 'session', p_session_id::text,
       jsonb_build_object('stages_confirmed', v_count, 'stage', p_stage));
  end if;

  return json_build_object(
    'session_id', p_session_id,
    'stages_confirmed', v_count
  );
end;
$$;


-- ── The sweep ─────────────────────────────────────────────────────────
create or replace function public.sweep_session_reconfirmations()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_created int := 0;
  v_at_risk int := 0;
begin
  if not public.flag_on_for_me('enableMentorReconfirmation') then
    raise exception 'FEATURE_DISABLED';
  end if;

  -- 1. Open a rung for anything now inside the window. `on conflict do
  --    nothing` on (session_id, stage) is the idempotency: running this
  --    every minute creates each rung exactly once.
  --
  --    Only PAID classes. A free class that does not happen costs a
  --    learner their evening, which matters — but the obligation ladder
  --    is for money, and putting it on free classes would make the free
  --    tier the one with more obligations.
  insert into public.session_reconfirmations (session_id, stage, due_at)
  select s.id, v.stage, s.scheduled_at - v.lead
    from public.sessions s
    cross join (values ('t24', interval '24 hours'),
                       ('t2',  interval '2 hours')) as v(stage, lead)
   where s.status in ('scheduled','confirmed')
     and s.price_paise > 0
     and s.scheduled_at > now()
     and s.scheduled_at - v.lead <= now()
  on conflict (session_id, stage) do nothing;

  get diagnostics v_created = row_count;

  -- 2. Anything past due and unanswered is at risk. Set once — the
  --    `at_risk_at is null` guard keeps the timestamp as the FIRST
  --    moment we noticed, not the most recent sweep.
  update public.session_reconfirmations r
     set at_risk_at = now()
   where r.confirmed_at is null
     and r.at_risk_at is null
     and r.due_at <= now()
     and exists (
       select 1 from public.sessions s
        where s.id = r.session_id
          and s.status in ('scheduled','confirmed')
          and s.scheduled_at > now()
     );

  get diagnostics v_at_risk = row_count;

  if v_at_risk > 0 then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (null, 'system', 'session.reconfirmation_at_risk', 'session', 'sweep',
       jsonb_build_object('marked', v_at_risk));
  end if;

  return json_build_object('rungs_opened', v_created, 'marked_at_risk', v_at_risk);
end;
$$;


-- ── What an operator, and the notifier, need to read ──────────────────
create or replace function public.sessions_at_risk()
returns table (
  session_id   uuid,
  title        text,
  mentor_id    uuid,
  mentor_name  text,
  scheduled_at timestamptz,
  stage        text,
  due_at       timestamptz,
  at_risk_at   timestamptz,
  notified_at  timestamptz,
  seats_sold   int,
  amount_paise int
)
language sql stable security definer set search_path = public
as $$
  select s.id, s.title, s.mentor_id, p.full_name, s.scheduled_at,
         r.stage, r.due_at, r.at_risk_at, r.notified_at,
         (select count(*)::int from public.session_participants sp
           where sp.session_id = s.id and sp.seat_status = 'confirmed'),
         (select coalesce(sum(o.amount_paise), 0)::int from public.payment_orders o
           where o.session_id = s.id and o.status in ('paid_held','released'))
    from public.session_reconfirmations r
    join public.sessions s on s.id = r.session_id
    join public.profiles p on p.id = s.mentor_id
   where r.at_risk_at is not null
     and r.confirmed_at is null
     and s.status in ('scheduled','confirmed')
     and s.scheduled_at > now()
   -- Most money and most people first: that is the order an operator with
   -- twenty minutes should work in.
   order by (select coalesce(sum(o.amount_paise), 0) from public.payment_orders o
              where o.session_id = s.id and o.status in ('paid_held','released')) desc,
            s.scheduled_at asc;
$$;

-- Marks a rung as notified so the TypeScript notifier is idempotent
-- without needing caller discipline.
create or replace function public.mark_reconfirmation_notified(p_session_id uuid, p_stage text)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_count int;
begin
  update public.session_reconfirmations
     set notified_at = now()
   where session_id = p_session_id and stage = p_stage and notified_at is null;
  get diagnostics v_count = row_count;
  return json_build_object('marked', v_count);
end;
$$;


-- ═══════════════════════════════════════════════════════════════════════
--  FLAGS — both off
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags
  (key, enabled, description, label, category, risk_level, lifecycle,
   is_guardrail, is_connected, rollout)
values
  ('enableMentorReliabilityStat', false,
   'Show delivered-out-of-committed on a public mentor profile, withheld below five classes. The abandonment count is shown either way — this flag only controls the ratio that puts it in proportion.',
   'Mentor reliability figure', 'trust', 'medium', 'beta', false, true, 'none'),
  ('enableMentorReconfirmation', false,
   'Ask a mentor to reconfirm a paid class 24 hours and 2 hours before it starts, and flag silence to operations. Learners are never told a class is unconfirmed.',
   'Reconfirm before a class', 'delivery', 'medium', 'beta', false, true, 'none')
on conflict (key) do nothing;
