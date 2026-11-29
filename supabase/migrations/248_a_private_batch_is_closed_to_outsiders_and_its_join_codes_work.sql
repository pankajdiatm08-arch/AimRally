-- ═══════════════════════════════════════════════════════════════════════
--  248 — A PRIVATE BATCH IS CLOSED TO OUTSIDERS, AND ITS JOIN CODES WORK
-- ═══════════════════════════════════════════════════════════════════════
--  The owner's scenario: a coaching or library centre with its own
--  students, a couple of mentors and a few classes, where only its own
--  students may join. The audit (src/lib/db/pglite/coachingCentreBatch
--  .test.ts) confirmed on real Postgres, after 247 closed the direct insert:
--
--   GAP 3–6  Four SECURITY DEFINER doors never asked whether the person may
--            hold a seat in a ROSTER class — a definer bypasses RLS, so the
--            read rule did not apply: `create_payment_order`,
--            `create_seat_order`, `admit_to_session`, and the waitlist
--            (`join_waitlist` → `offer_next_waitlist_seat` →
--            `claim_waitlist_seat`). An outsider holding the class id got a
--            reserved seat or an order (or, free, a confirmed seat), and
--            then sight of the class. None gave a free PAID seat.
--            `offer_next_waitlist_seat` also checked no caller at all.
--   DEFECT A Every VALID cohort join code raised 42702: the function
--            `returns table (cohort_id …)`, so `where cohort_id = …` was
--            ambiguous. The family CLAUDE.md lists five times (065, 117,
--            060 …), invisible to `test:bridge` because it runs signed out.
--   GAP 7    Behind A: the upsert re-activated ANY non-active row, so a
--            student the centre REMOVED would walk back in with a live code.
--   GAP 8    The centre's own admins could not open their batch's roster
--            classes (`can_see_roster_session` did not name them).
--   GAP 9    Any partner could push their own class into a batch they are
--            not on; the batch's students then saw it listed.
--   RULE 6   `invite_to_cohort`, `attach_session_to_cohort` and
--            `detach_session_from_cohort` wrote no audit row.
--
--  NOT HERE (deferred, still pinned as `it.fails`): DEFECT B — a refused
--  join code is never logged, because the log row is written and then the
--  raise rolls it back. Fixing it means refusals stop being errors, which
--  changes the contract both drivers and the app rely on, for a log line.
--
--  The money paths are edited by ANCHOR (each anchor must occur exactly
--  once, and the stored body must equal the old body plus the edit), so
--  nothing else in them can change. The small cohort functions are
--  restated whole. Grants are kept by `create or replace`.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Who may hold a seat in a class ──────────────────────────────────
-- The roster rule, for a NAMED person (a payer buying for others, a mentor
-- admitting a learner), as the definer doors need it. A public or unlisted
-- class: anyone. A roster class: its partner, its co-partners, someone who
-- already holds an unreleased seat, or an active member of a cohort it is
-- attached to.
create or replace function public.may_hold_seat(p_session_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.sessions s
     where s.id = p_session_id
       and (s.visibility <> 'roster' or s.mentor_id = p_user_id)
  ) or exists (
    select 1 from public.session_participants sp
     where sp.session_id = p_session_id and sp.user_id = p_user_id and sp.seat_status <> 'released'
  ) or exists (
    select 1 from public.session_co_mentors cm
     where cm.session_id = p_session_id and cm.mentor_id = p_user_id
  ) or exists (
    select 1
      from public.cohort_sessions cs
      join public.cohort_members m on m.cohort_id = cs.cohort_id
     where cs.session_id = p_session_id and m.user_id = p_user_id and m.status = 'active'
  );
$$;

revoke all on function public.may_hold_seat(uuid, uuid) from public, anon, authenticated;
grant execute on function public.may_hold_seat(uuid, uuid) to service_role;

comment on function public.may_hold_seat(uuid, uuid) is
  '248: may this person hold a seat in this class? Public/unlisted: yes. Roster: the partner, a co-partner, an existing seat holder, or an active member of an attached cohort. Called inside the seat-writing definer functions; not callable by clients.';

-- ── 2. Anchored edits to the seat doors ────────────────────────────────
create or replace function pg_temp.anchored_edit(p_fn text, p_old text, p_new text)
returns void
language plpgsql
as $f$
declare
  v_oid   oid;
  v_src   text;
  v_count int;
begin
  select p.oid into strict v_oid from pg_proc p
   where p.proname = p_fn and p.pronamespace = 'public'::regnamespace;
  select p.prosrc into v_src from pg_proc p where p.oid = v_oid;
  v_count := (length(v_src) - length(replace(v_src, p_old, ''))) / length(p_old);
  if v_count <> 1 then
    raise exception '248: the anchor "%" occurs % times in %, not once', left(p_old, 70), v_count, p_fn;
  end if;
  execute replace(pg_get_functiondef(v_oid), p_old, p_new);
  if (select p.prosrc from pg_proc p where p.oid = v_oid) is distinct from replace(v_src, p_old, p_new) then
    raise exception '248: % is not exactly its old body plus the edit', p_fn;
  end if;
end;
$f$;

-- The same refusal anyone gets for a class they cannot see: NOT_FOUND, so
-- the door is no oracle for which roster classes exist.
select pg_temp.anchored_edit('create_payment_order',
  $a$if not found then raise exception 'NOT_FOUND: no such session'; end if;$a$,
  $a$if not found then raise exception 'NOT_FOUND: no such session'; end if;
  -- 248: a roster class only for those who may hold a seat in it.
  if not public.may_hold_seat(p_session_id, v_uid) then raise exception 'NOT_FOUND: no such session'; end if;$a$);

-- The payer must be allowed in, and so must every person a seat is for.
select pg_temp.anchored_edit('create_seat_order',
  $a$if not found then raise exception 'NOT_FOUND: no such session'; end if;$a$,
  $a$if not found then raise exception 'NOT_FOUND: no such session'; end if;
  -- 248: a roster class only for those who may hold a seat in it — payer and every beneficiary.
  if not public.may_hold_seat(p_session_id, v_payer)
     or exists (select 1 from unnest(p_beneficiaries) as b(who) where not public.may_hold_seat(p_session_id, b.who)) then
    raise exception 'NOT_FOUND: no such session';
  end if;$a$);

-- The LEARNER being admitted is checked, whoever admits them (self, or the
-- mentor answering a join request).
select pg_temp.anchored_edit('admit_to_session',
  $a$if not found then raise exception 'NOT_FOUND: no such session'; end if;$a$,
  $a$if not found then raise exception 'NOT_FOUND: no such session'; end if;
  -- 248: a roster class only for those who may hold a seat in it.
  if not public.may_hold_seat(p_session_id, p_learner_id) then raise exception 'NOT_FOUND: no such session'; end if;$a$);

select pg_temp.anchored_edit('join_waitlist',
  $a$if v_session.status not in ('scheduled','confirmed') then$a$,
  $a$-- 248: a roster class's waitlist only for those who may hold a seat in it.
  if not public.may_hold_seat(p_session_id, v_uid) then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.status not in ('scheduled','confirmed') then$a$);

select pg_temp.anchored_edit('claim_waitlist_seat',
  $a$select * into v_session from public.sessions where id = p_session_id for update;$a$,
  $a$select * into v_session from public.sessions where id = p_session_id for update;
  -- 248: defence in depth — a stale waitlist entry cannot seat an outsider.
  if not public.may_hold_seat(p_session_id, v_uid) then raise exception 'NOT_FOUND: no such session'; end if;$a$);

-- Who may advance a waitlist: the service (sweeps), an admin, the class's
-- partner, or someone with a seat row in it (the learner who just
-- withdrew — `respondToChange` calls this as them). Not a stranger, and not
-- a signed-out caller: the function had no check and no revoke.
select pg_temp.anchored_edit('offer_next_waitlist_seat',
  $a$update public.session_waitlist w$a$,
  $a$-- 248: not a stranger's lever.
  if not (
       (auth.uid() is null and coalesce(auth.jwt() ->> 'role', '') not in ('anon', 'authenticated'))
    or public.is_admin()
    or exists (select 1 from public.sessions s where s.id = p_session_id and s.mentor_id = auth.uid())
    or exists (select 1 from public.session_participants sp where sp.session_id = p_session_id and sp.user_id = auth.uid())
  ) then
    raise exception 'FORBIDDEN';
  end if;

  update public.session_waitlist w$a$);

-- ── 3. Join codes work, and never re-admit someone the centre removed ──
create or replace function public.redeem_cohort_join_code(p_code text)
returns table (cohort_id uuid, outcome text, member_role text)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
-- 248: `cohort_id` and `member_role` are also OUTPUT names, so every
-- unqualified column reference below was ambiguous (42702) on every valid
-- code. Columns win.
declare
  v_uid uuid := auth.uid();
  v_policy public.cohort_join_policies;
  v_existing text;
  v_outcome text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_policy from public.cohort_join_policies
   where code = upper(trim(p_code)) limit 1;

  -- Not found, inactive, expired or exhausted all answer identically.
  if v_policy.id is null
     or not v_policy.active
     or (v_policy.expires_at is not null and v_policy.expires_at <= now())
     or (v_policy.max_uses is not null and v_policy.uses >= v_policy.max_uses)
  then
    if v_policy.id is not null then
      insert into public.cohort_join_events
        (cohort_id, user_id, policy_id, method, member_role, outcome, reason)
      values (v_policy.cohort_id, v_uid, v_policy.id, v_policy.method, v_policy.member_role,
              'refused',
              case
                when not v_policy.active then 'policy switched off'
                when v_policy.expires_at is not null and v_policy.expires_at <= now() then 'expired'
                else 'use cap reached'
              end);
    end if;
    raise exception 'JOIN_CODE_INVALID';
  end if;

  select status into v_existing from public.cohort_members
   where cohort_id = v_policy.cohort_id and user_id = v_uid;

  if v_existing = 'active' then
    return query select v_policy.cohort_id, 'already_member'::text, v_policy.member_role;
    return;
  end if;

  -- 248 (GAP 7): somebody the centre REMOVED does not walk back in with a
  -- code. Same answer as every other refusal — no oracle — and the centre can
  -- still invite them again deliberately.
  if v_existing = 'removed' then
    raise exception 'JOIN_CODE_INVALID';
  end if;

  -- An approval door never admits directly; it queues.
  v_outcome := case when v_policy.method = 'approval' then 'pending_approval' else 'joined' end;

  insert into public.cohort_members
    (cohort_id, user_id, member_role, status, invited_by, invited_at, joined_at)
  values (
    v_policy.cohort_id, v_uid, v_policy.member_role,
    case when v_outcome = 'joined' then 'active' else 'invited' end,
    v_policy.created_by, now(),
    case when v_outcome = 'joined' then now() else null end
  )
  on conflict (cohort_id, user_id) do update
     set member_role = excluded.member_role,
         status      = excluded.status,
         joined_at   = excluded.joined_at;

  -- The cap counts admissions, including ones parked for approval: a queue
  -- of two hundred is exactly what a cap exists to prevent.
  update public.cohort_join_policies set uses = uses + 1, updated_at = now()
   where id = v_policy.id;

  insert into public.cohort_join_events
    (cohort_id, user_id, policy_id, method, member_role, outcome, reason)
  values (v_policy.cohort_id, v_uid, v_policy.id, v_policy.method, v_policy.member_role, v_outcome, null);

  return query select v_policy.cohort_id, v_outcome, v_policy.member_role;
end; $$;

-- ── 4. The centre's own admins can open their batch's roster classes ───
create or replace function public.can_see_roster_session(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    -- Already holds a seat, whatever its state: a reserved seat still needs
    -- the page it is reserved on.
    select 1 from public.session_participants
     where session_id = p_session_id and user_id = auth.uid()
  ) or exists (
    select 1 from public.session_co_mentors
     where session_id = p_session_id and mentor_id = auth.uid()
  ) or exists (
    -- Attached to a cohort this person is an active member of. This is what
    -- finally makes a cohort a gate rather than an extra shelf.
    select 1
      from public.cohort_sessions cs
      join public.cohort_members cm on cm.cohort_id = cs.cohort_id
     where cs.session_id = p_session_id
       and cm.user_id = auth.uid()
       and cm.status = 'active'
  ) or exists (
    -- 248 (GAP 8): the centre that runs the batch can open its classes —
    -- `cohort_session_list` already listed them to it, and the link 404'd.
    select 1 from public.cohort_sessions cs
     where cs.session_id = p_session_id and public.can_admin_cohort(cs.cohort_id)
  );
$$;

-- ── 5. Only the batch decides what is in the batch, and it is audited ──
create or replace function public.attach_session_to_cohort(
  p_cohort_id uuid, p_session_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_cohort public.cohorts%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;

  select * into v_cohort from public.cohorts where id = p_cohort_id;
  if not found then raise exception 'NOT_FOUND: no such cohort'; end if;

  -- 248 (GAP 9): being the class's partner is not enough — they must also be
  -- an active MENTOR on this batch. Before, any partner could push their own
  -- class in front of a batch they had never been invited to.
  if not public.can_admin_cohort(p_cohort_id)
     and not (
       v_session.mentor_id = v_uid
       and exists (
         select 1 from public.cohort_members
          where cohort_id = p_cohort_id and user_id = v_uid
            and status = 'active' and member_role = 'mentor'
       )
     ) then
    raise exception 'FORBIDDEN';
  end if;

  -- An admin attaching somebody else's session needs that mentor to already
  -- be on the roster. Membership is the consent.
  if v_session.mentor_id <> v_uid and not exists (
    select 1 from public.cohort_members
     where cohort_id = p_cohort_id and user_id = v_session.mentor_id
       and status = 'active' and member_role = 'mentor'
  ) then
    raise exception 'FORBIDDEN: that mentor is not an active mentor on this cohort';
  end if;

  if v_session.vertical_key <> v_cohort.vertical_key then
    raise exception 'CONFLICT: the session and the cohort are in different tracks';
  end if;

  insert into public.cohort_sessions (cohort_id, session_id, attached_by)
  values (p_cohort_id, p_session_id, v_uid)
  on conflict (cohort_id, session_id) do nothing;

  if found then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
    values (v_uid, case when public.can_admin_cohort(p_cohort_id) then 'admin' else 'mentor' end,
            'cohort.session_attached', 'cohort', p_cohort_id::text, null,
            jsonb_build_object('session_id', p_session_id));
  end if;
end;
$$;

create or replace function public.detach_session_from_cohort(
  p_cohort_id uuid, p_session_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_mentor uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select mentor_id into v_mentor from public.sessions where id = p_session_id;
  if v_mentor <> v_uid and not public.can_admin_cohort(p_cohort_id) then
    raise exception 'FORBIDDEN';
  end if;

  delete from public.cohort_sessions
   where cohort_id = p_cohort_id and session_id = p_session_id;

  -- 248 (rule 6): who took a class out of a batch is on the record.
  if found then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
    values (v_uid, case when public.can_admin_cohort(p_cohort_id) then 'admin' else 'mentor' end,
            'cohort.session_detached', 'cohort', p_cohort_id::text, null,
            jsonb_build_object('session_id', p_session_id));
  end if;
end;
$$;

create or replace function public.invite_to_cohort(
  p_cohort_id uuid, p_user_id uuid, p_member_role text default 'learner'
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_existing public.cohort_members%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.can_admin_cohort(p_cohort_id) then
    raise exception 'FORBIDDEN: not an administrator of that cohort';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'NOT_FOUND: no such person';
  end if;

  select * into v_existing from public.cohort_members
   where cohort_id = p_cohort_id and user_id = p_user_id;

  -- Re-inviting an active member is a no-op rather than an error: an admin
  -- clicking twice on a roster of forty should not see a failure.
  if found and v_existing.status = 'active' then
    return json_build_object('status', 'active', 'changed', false);
  end if;

  insert into public.cohort_members (cohort_id, user_id, member_role, status, invited_by, invited_at)
  values (p_cohort_id, p_user_id, coalesce(p_member_role, 'learner'), 'invited', v_uid, now())
  on conflict (cohort_id, user_id) do update
    set status = 'invited', member_role = excluded.member_role,
        invited_by = excluded.invited_by, invited_at = now(), joined_at = null;

  -- 248 (rule 6): an invitation — including re-inviting someone removed — is on the record.
  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'cohort.member_invited', 'cohort', p_cohort_id::text, null,
          jsonb_build_object('user_id', p_user_id, 'member_role', coalesce(p_member_role, 'learner'),
                             'previous_status', v_existing.status));

  return json_build_object('status', 'invited', 'changed', true);
end;
$$;

-- ── 6. Proof, in the chain ──────────────────────────────────────────────
do $proof$
declare
  v_fn text;
begin
  foreach v_fn in array array['create_payment_order', 'create_seat_order', 'admit_to_session',
                              'join_waitlist', 'claim_waitlist_seat'] loop
    if position('may_hold_seat' in (select p.prosrc from pg_proc p
                                      where p.proname = v_fn and p.pronamespace = 'public'::regnamespace)) = 0 then
      raise exception '248: % does not check may_hold_seat', v_fn;
    end if;
  end loop;
  if position('FORBIDDEN' in (select p.prosrc from pg_proc p
                                where p.proname = 'offer_next_waitlist_seat' and p.pronamespace = 'public'::regnamespace)) = 0 then
    raise exception '248: offer_next_waitlist_seat has no caller check';
  end if;
  if position('#variable_conflict use_column' in (select p.prosrc from pg_proc p
                                                   where p.proname = 'redeem_cohort_join_code' and p.pronamespace = 'public'::regnamespace)) = 0 then
    raise exception '248: redeem_cohort_join_code still resolves names ambiguously';
  end if;
  -- A signed-out caller is still refused before any of it.
  begin
    perform * from public.redeem_cohort_join_code('NOTACODE');
    raise exception '248: a signed-out redeem was not refused';
  exception when others then
    if sqlerrm not like 'UNAUTHENTICATED%' then raise; end if;
  end;
end $proof$;
