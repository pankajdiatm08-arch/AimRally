-- ═══════════════════════════════════════════════════════════════════════
--  129 — A SERIAL GHOST STOPS TAKING NEW BOOKINGS
-- ═══════════════════════════════════════════════════════════════════════
--
--  `mentor_profiles.abandonment_flags` has been incrementing since 015 and
--  gating NOTHING. A mentor can abandon a class, be flagged, and accept
--  ten more the same afternoon. The counter is published on their profile
--  and that is the entire consequence.
--
-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  WHY THIS IS NOT `role_memberships.status = 'suspended'`
-- ═══════════════════════════════════════════════════════════════════════
--
--  That was the obvious implementation and it is catastrophic. Suspending
--  the mentor role makes `is_verified_mentor()` false, and everything
--  downstream follows:
--
--    · `get_public_mentor` returns null → their profile 404s, so learners
--      in an UPCOMING PAID CLASS can no longer see who is teaching them
--    · `requireRole(["mentor"])` fails → they cannot open
--      /sessions/[id]/manage, so they cannot start the room, cannot
--      reschedule, and CANNOT EVEN CANCEL
--    · `assert_can_publish_in` raises, which is the only part we wanted
--
--  So punishing one abandonment would guarantee the abandonment of every
--  remaining class they had already sold. The platform would ghost those
--  learners itself, at scale, as a consequence of its own enforcement.
--
--  THE RESTRICTION IS THEREFORE NARROW BY CONSTRUCTION: it blocks TAKING
--  ON NEW WORK and leaves every existing obligation fully intact. A
--  restricted mentor keeps their role, their profile, their manage pages
--  and their ability to cancel properly. They simply cannot sell another
--  seat until it is lifted.
--
-- ═══════════════════════════════════════════════════════════════════════
--  ⚠️  COUNT ALONE IS THE WRONG TRIGGER — THE DENOMINATOR MATTERS
-- ═══════════════════════════════════════════════════════════════════════
--
--  "3 abandonments" is a different fact for someone who has taught 4
--  classes and someone who has taught 400. Restricting on the count alone
--  would punish the platform's most active mentors hardest, purely for
--  having a longer history. 128 Part A built the denominator; this is what
--  it was for.
--
--  The rule is therefore BOTH: enough ghosts to not be an accident, AND a
--  delivery rate low enough to be a pattern.
--
--      2 of 2   →   0% delivered  → restricted
--      2 of 200 →  99% delivered  → not restricted
--
--  ⚠️  ROLE SUSPENSION IS STILL POSSIBLE, BUT ONLY BY AN ADMIN, AND ONLY
--      WHEN IT CANNOT ORPHAN A SOLD CLASS. `admin_suspend_mentor_role`
--      refuses while any upcoming class of theirs has a paid seat. That is
--      not a courtesy to the mentor; it is protection for the learners who
--      would otherwise be the collateral.
-- ═══════════════════════════════════════════════════════════════════════


create table public.mentor_restriction_settings (
  id                  boolean primary key default true check (id),
  -- Enough ghosts that it is not one bad day.
  min_ghosts          int not null default 2 check (min_ghosts >= 1),
  -- And a delivery rate low enough to be a pattern rather than a history.
  max_reliability_bps int not null default 8000
                      check (max_reliability_bps between 0 and 10000),
  updated_by          uuid references public.profiles(id),
  updated_at          timestamptz not null default now()
);

insert into public.mentor_restriction_settings (id) values (true)
on conflict (id) do nothing;

alter table public.mentor_restriction_settings enable row level security;

create policy mentor_restriction_settings_read
  on public.mentor_restriction_settings for select
  using (public.is_admin());

create policy mentor_restriction_settings_write
  on public.mentor_restriction_settings for update
  using (public.has_scope('safety')) with check (public.has_scope('safety'));


create table public.mentor_publishing_restrictions (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,

  restricted_at  timestamptz not null default now(),
  -- Null on the system path: nobody decided, a rule fired. An admin id
  -- means a human chose it, which reads differently in an audit.
  restricted_by  uuid references public.profiles(id),
  reason         text not null check (length(trim(reason)) >= 3),

  -- The evidence AS IT STOOD. Recorded rather than recomputed later: the
  -- mentor's record keeps changing, and a restriction has to be defensible
  -- on the facts that caused it.
  ghosts_at_restriction      int not null default 0,
  delivered_at_restriction   int not null default 0,
  reliability_bps_at_restriction int,

  lifted_at      timestamptz,
  lifted_by      uuid references public.profiles(id),
  lifted_reason  text,

  created_at     timestamptz not null default now()
);

-- One live restriction per mentor. Also the idempotency key: the evaluator
-- runs on every abandonment and must not stack duplicates.
create unique index mentor_publishing_restrictions_one_live
  on public.mentor_publishing_restrictions (user_id)
  where lifted_at is null;

create index mentor_publishing_restrictions_user
  on public.mentor_publishing_restrictions (user_id, restricted_at desc);

alter table public.mentor_publishing_restrictions enable row level security;

-- ⚠️  THE MENTOR CAN READ THEIR OWN. A restriction they cannot see is a
--     trap: they would discover it as an unexplained failure when trying
--     to publish, with nothing to act on. Being told, with the reason and
--     a route to appeal, is the difference between enforcement and a bug.
create policy mentor_publishing_restrictions_self_read
  on public.mentor_publishing_restrictions for select
  using (user_id = auth.uid());

create policy mentor_publishing_restrictions_admin_read
  on public.mentor_publishing_restrictions for select
  using (public.is_admin());

comment on table public.mentor_publishing_restrictions is
  'Blocks a mentor from taking on NEW work. Deliberately not role suspension: '
  'that would stop them opening their own manage page and cancelling properly, '
  'turning one abandonment into many. See migration 129.';


-- ── Is this mentor restricted, and on what evidence? ──────────────────
create or replace function public.mentor_restriction_status(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_row public.mentor_publishing_restrictions%rowtype;
begin
  select * into v_row
    from public.mentor_publishing_restrictions
   where user_id = p_user_id and lifted_at is null
   limit 1;

  if not found then
    return json_build_object('restricted', false);
  end if;

  return json_build_object(
    'restricted',      true,
    'since',           v_row.restricted_at,
    'reason',          v_row.reason,
    'by_admin',        v_row.restricted_by is not null,
    'ghosts',          v_row.ghosts_at_restriction,
    'delivered',       v_row.delivered_at_restriction,
    'reliability_bps', v_row.reliability_bps_at_restriction,
    -- Stated in the payload so no UI has to remember it and get it wrong.
    'can_deliver_existing', true
  );
end;
$$;


-- ── The rule, evaluated after an abandonment ──────────────────────────
create or replace function public.evaluate_mentor_restriction(p_user_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_set  public.mentor_restriction_settings%rowtype;
  v_rel  json;
  v_ghosts int;
  v_delivered int;
  v_bps  int;
  v_committed int;
  v_id   uuid;
begin
  -- Fails closed: with the flag off nothing is ever restricted. An
  -- enforcement rule switching itself on by being deployed is how a
  -- mentor gets blocked by a migration nobody announced.
  if not public.flag_on_for_me('enableMentorPublishingRestriction') then
    return json_build_object('restricted', false, 'skipped', 'feature_disabled');
  end if;

  select * into v_set from public.mentor_restriction_settings where id;

  v_rel := public.mentor_reliability(p_user_id);
  v_ghosts    := coalesce((v_rel->>'ghosted')::int, 0);
  v_delivered := coalesce((v_rel->>'delivered')::int, 0);
  v_committed := v_ghosts + v_delivered;

  if v_ghosts < v_set.min_ghosts then
    return json_build_object('restricted', false, 'reason', 'below the ghost threshold');
  end if;

  -- ⚠️  COMPUTED HERE EVEN WHEN THE PUBLIC RATIO IS WITHHELD.
  --     `mentor_reliability` returns null bps below its display minimum
  --     because a ratio out of two classes is noise TO A READER. For
  --     ENFORCEMENT it is the most important case there is: 2 of 2 ghosted
  --     is the clearest possible signal, and deferring to the display rule
  --     would have made a brand-new serial ghost the one person the rule
  --     could not touch.
  if v_committed = 0 then
    return json_build_object('restricted', false, 'reason', 'nothing committed');
  end if;
  v_bps := (v_delivered::bigint * 10000 / v_committed)::int;

  if v_bps >= v_set.max_reliability_bps then
    return json_build_object(
      'restricted', false,
      'reason', format('%s of %s delivered is above the threshold', v_delivered, v_committed));
  end if;

  -- Idempotent via the partial unique index: the evaluator runs on every
  -- abandonment and must not stack restrictions.
  insert into public.mentor_publishing_restrictions
    (user_id, restricted_by, reason,
     ghosts_at_restriction, delivered_at_restriction, reliability_bps_at_restriction)
  values
    (p_user_id, null,
     format('%s abandoned of %s committed classes (%s%% delivered)',
            v_ghosts, v_committed, v_bps / 100),
     v_ghosts, v_delivered, v_bps)
  on conflict (user_id) where lifted_at is null do nothing
  returning id into v_id;

  if v_id is null then
    return json_build_object('restricted', true, 'already', true);
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (null, 'system', 'mentor.publishing_restricted', 'profile', p_user_id::text,
     'delivery record below threshold',
     jsonb_build_object('ghosts', v_ghosts, 'delivered', v_delivered,
                        'reliability_bps', v_bps, 'restriction_id', v_id));

  return json_build_object('restricted', true, 'restriction_id', v_id,
                           'ghosts', v_ghosts, 'reliability_bps', v_bps);
end;
$$;


-- ── The gate: re-declared to consult the restriction ──────────────────
--
-- Everything else is 026 unchanged, including the `general` open track.
create or replace function public.assert_can_publish_in(p_domain text)
returns void
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- ⚠️  BEFORE the domain checks, because it applies to every track
  --     including `general`. Leaving the open track unguarded would make
  --     the restriction trivially avoidable by publishing there instead.
  if exists (
    select 1 from public.mentor_publishing_restrictions
     where user_id = v_uid and lifted_at is null
  ) then
    raise exception 'PUBLISHING_RESTRICTED: your delivery record is under review, so new classes are paused. Classes you have already sold are unaffected.';
  end if;

  if p_domain = 'general' then
    if not exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = 'mentor' and status = 'active'
    ) then
      raise exception 'VERIFICATION_REQUIRED';
    end if;
    return;
  end if;

  if not public.is_verified_in_domain(v_uid, p_domain) then
    raise exception 'NOT_VERIFIED_IN_DOMAIN: you are not verified in %', p_domain;
  end if;
end;
$$;


-- ── Admin: lift, or impose by hand ────────────────────────────────────
create or replace function public.admin_lift_mentor_restriction(
  p_user_id uuid,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_id uuid;
begin
  perform public.require_scope('safety');
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.mentor_publishing_restrictions
     set lifted_at = now(), lifted_by = auth.uid(), lifted_reason = trim(p_reason)
   where user_id = p_user_id and lifted_at is null
   returning id into v_id;

  if v_id is null then
    raise exception 'NOT_FOUND: this mentor is not restricted';
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (auth.uid(), 'admin', 'mentor.publishing_restriction_lifted', 'profile',
     p_user_id::text, trim(p_reason), jsonb_build_object('restriction_id', v_id));

  return json_build_object('lifted', true, 'restriction_id', v_id);
end;
$$;

create or replace function public.admin_restrict_mentor(
  p_user_id uuid,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_rel json;
  v_id  uuid;
begin
  perform public.require_scope('safety');
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  v_rel := public.mentor_reliability(p_user_id);

  insert into public.mentor_publishing_restrictions
    (user_id, restricted_by, reason,
     ghosts_at_restriction, delivered_at_restriction, reliability_bps_at_restriction)
  values
    (p_user_id, auth.uid(), trim(p_reason),
     coalesce((v_rel->>'ghosted')::int, 0),
     coalesce((v_rel->>'delivered')::int, 0),
     (v_rel->>'reliability_bps')::int)
  on conflict (user_id) where lifted_at is null do nothing
  returning id into v_id;

  if v_id is null then
    raise exception 'CONFLICT: this mentor is already restricted';
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (auth.uid(), 'admin', 'mentor.publishing_restricted', 'profile',
     p_user_id::text, trim(p_reason),
     jsonb_build_object('restriction_id', v_id, 'by_admin', true));

  return json_build_object('restricted', true, 'restriction_id', v_id);
end;
$$;


-- ── Role suspension: possible, but it may not orphan a sold class ─────
create or replace function public.admin_suspend_mentor_role(
  p_user_id uuid,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_upcoming int;
  v_seats    int;
begin
  perform public.require_scope('safety');
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;
  if p_user_id = auth.uid() then
    raise exception 'CANNOT_REVOKE_SELF';
  end if;

  -- ⚠️  THE GUARD THIS FUNCTION EXISTS FOR.
  --
  --     Suspending the role stops them opening /sessions/[id]/manage, so
  --     they can no longer start, reschedule OR CANCEL a class they have
  --     already sold. Doing it while paid seats are outstanding would make
  --     the platform the cause of the very abandonment it is punishing.
  --
  --     Cancel or reassign those classes first — then suspend.
  select count(*), coalesce(sum(x.paid), 0)
    into v_upcoming, v_seats
  from (
    select s.id,
           (select count(*) from public.payment_orders o
             where o.session_id = s.id
               and o.status in ('paid_held','released','partially_refunded')) as paid
      from public.sessions s
     where s.mentor_id = p_user_id
       and s.status in ('scheduled','confirmed','live')
       and s.scheduled_at > now()
  ) x
  where x.paid > 0;

  if coalesce(v_upcoming, 0) > 0 then
    raise exception
      'CONFLICT: % upcoming class(es) still hold % paid seat(s). Cancel or reassign them first — suspending now would leave those learners with a mentor who cannot even cancel.',
      v_upcoming, v_seats;
  end if;

  update public.role_memberships
     set status = 'suspended', updated_at = now()
   where user_id = p_user_id and role = 'mentor' and status = 'active';

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (auth.uid(), 'admin', 'mentor.role_suspended', 'profile', p_user_id::text,
     trim(p_reason), '{}'::jsonb);

  return json_build_object('suspended', true);
end;
$$;


-- ── Wired into detection, which is the only place a ghost is recorded ──
--
-- Re-declared from 027. The single added line is the evaluator call; the
-- refund behaviour and the not_held branch are unchanged.
create or replace function public.detect_session_outcomes(p_grace_minutes int default 15)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_no_show  int := 0;
  v_not_held int := 0;
  v_refunded int := 0;
  v_restricted int := 0;
  v_result   json;
  r record;
begin
  for r in
    select s.id, s.mentor_id,
           (select count(*) from public.session_participants p
             where p.session_id = s.id and p.attended = true) as attended
    from public.sessions s
    where s.status in ('scheduled','confirmed','live')
      and s.scheduled_at + make_interval(mins => p_grace_minutes) <= now()
      and s.mentor_joined_at is null
  loop
    if r.attended > 0 then
      update public.sessions set status = 'mentor_no_show' where id = r.id;
      update public.mentor_profiles
         set abandonment_flags = abandonment_flags + 1
       where user_id = r.mentor_id;

      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (null, 'system', 'session.mentor_no_show', 'session', r.id::text,
         json_build_object('attended', r.attended)::jsonb);

      -- The one new line. Evaluated per abandonment, immediately, so a
      -- serial ghost cannot accept more work in the window between the
      -- flag being recorded and somebody noticing.
      if (public.evaluate_mentor_restriction(r.mentor_id)->>'restricted')::boolean then
        v_restricted := v_restricted + 1;
      end if;

      v_no_show := v_no_show + 1;
    else
      update public.sessions set status = 'not_held' where id = r.id;
      insert into public.audit_log
        (actor_id, actor_role, action, entity_type, entity_id, metadata)
      values
        (null, 'system', 'session.not_held', 'session', r.id::text, '{}'::jsonb);
      v_not_held := v_not_held + 1;
    end if;

    -- ⚠️  EXACTLY AS 027 WROTE IT: one argument, inside the loop, per
    --     session. An earlier draft of this migration invented a
    --     two-argument call and hoisted it out into a set-based query over
    --     `updated_at >= now() - interval '1 hour'` — which would have
    --     re-refunded every session touched in the last hour on every
    --     sweep, and passed an argument the function does not take. The
    --     refund path is not what this migration is changing; it is
    --     reproduced verbatim.
    v_result := public.auto_refund_session(r.id);
    v_refunded := v_refunded + coalesce((v_result->>'refunded')::int, 0);
  end loop;

  return json_build_object('mentor_no_show', v_no_show,
                           'not_held', v_not_held,
                           'orders_refunded', v_refunded,
                           'mentors_restricted', v_restricted);
end;
$$;


insert into public.feature_flags
  (key, enabled, description, label, category, risk_level, lifecycle,
   is_guardrail, is_connected, rollout)
values
  ('enableMentorPublishingRestriction', false,
   'Pause new classes for a mentor whose delivery record falls below the threshold. Classes they have already sold are never affected — they keep their role, their profile and their ability to cancel properly.',
   'Pause new classes after abandonments', 'trust', 'high', 'beta', false, true, 'none')
on conflict (key) do nothing;
