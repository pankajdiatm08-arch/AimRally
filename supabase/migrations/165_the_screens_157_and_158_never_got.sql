-- ═══════════════════════════════════════════════════════════════════════
--  165. What 157 and 158 need before any of it can be used.
--
--  `verify:rpc-reachability` reported eight granted functions with no caller
--  anywhere. Seven of them are these four features, and building the UI
--  turned up why they were never wired: the migrations shipped the WRITE
--  halves and no reads, so there was nothing a screen could render.
--
--    · an institution's refund policy   — settable, never readable
--    · institution-owned teachers       — invite and respond, no list of either
--    · policy delegation                — request and decide, no queue
--    · per-class terms in a cohort      — a state function, and NOTHING that
--                                         could ever put a row there to have
--                                         a state
--
--  ⚠️  THE LAST ONE IS THE REAL MISS. `cohort_class_terms` has a table, a
--      state machine in `cohort_class_terms_state`, and not one function that
--      writes to it. The whole external-mentor negotiation — the case the
--      product exists to handle, where a college and an independent partner
--      must agree — was a table nobody could insert into.
--
--  Everything here is security definer with the same authority model as its
--  write half, because a list that shows more than the action allows is how
--  somebody learns what they cannot have.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. An institution's own refund policy, read back ───────────────────

create or replace function public.institution_refund_policy_get(p_institution_id uuid)
returns table (
  allowed_tiers text[], required_tier text,
  set_by uuid, set_by_name text, reason text, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select p.allowed_tiers, p.required_tier, p.set_by, pr.full_name, p.reason, p.updated_at
    from public.institution_refund_policy p
    left join public.profiles pr on pr.id = p.set_by
   where p.institution_id = p_institution_id
     -- Its own administrators, or staff. NOT the students: a college's
     -- internal fee rules are its own business, and what a learner needs is
     -- the terms on their own order, which they already get at checkout.
     and (public.is_institution_admin(p_institution_id)
          or public.has_scope('finance') or public.has_scope('platform'));
$$;

comment on function public.institution_refund_policy_get(uuid) is
  'The institution own refund policy. 157 could set this and nothing could read it back, so the screen had nothing to show and was never built (165).';

-- ── 2. Institution-owned teachers ──────────────────────────────────────

create or replace function public.institution_mentor_list(p_institution_id uuid)
returns table (
  user_id uuid, full_name text, verified_title text, status text,
  invited_at timestamptz, responded_at timestamptz, can_set_own_terms boolean
)
language sql stable security definer set search_path = public as $$
  select im.user_id, p.full_name, mp.verified_title, im.status,
         im.invited_at, im.responded_at,
         -- What the delegation request below is FOR, shown next to the
         -- person it concerns rather than on a separate screen.
         coalesce((
           select g.can_set_policy from public.refund_grants g
            where g.scope = 'mentor' and g.subject_id = im.user_id
         ), false)
    from public.institution_mentors im
    join public.profiles p on p.id = im.user_id
    left join public.mentor_profiles mp on mp.user_id = im.user_id
   where im.institution_id = p_institution_id
     and public.is_institution_admin(p_institution_id)
   order by im.status, p.full_name;
$$;

/**
 * The other side of the same table: what have I been asked to accept?
 *
 * ⚠️  WITHOUT THIS THE CONSENT WAS UNREACHABLE. 158 made affiliation require
 *     the teacher's agreement — the right call, since being named as a
 *     college's own staff changes who sets the terms on their classes — and
 *     then gave them no way to see the request. `respond_institution_mentor`
 *     existed and nothing could tell anybody it was waiting.
 */
create or replace function public.my_institution_mentor_invites()
returns table (
  institution_id uuid, institution_name text, institution_kind text,
  verified boolean, status text, invited_at timestamptz, invited_by_name text
)
language sql stable security definer set search_path = public as $$
  select i.id, i.name, i.kind, i.verified_at is not null,
         im.status, im.invited_at, p.full_name
    from public.institution_mentors im
    join public.institutions i on i.id = im.institution_id
    left join public.profiles p on p.id = im.invited_by
   where im.user_id = auth.uid()
     and im.status in ('invited', 'active')
   order by im.status, im.invited_at desc;
$$;

/**
 * An owner ends an affiliation.
 *
 * ⚠️  `removed`, NOT A DELETE. The row is why that teacher's classes were
 *     governed by the college's terms; erasing it makes a past decision
 *     unexplainable. Same reasoning as archived-not-deleted in 153.
 */
create or replace function public.remove_institution_mentor(
  p_institution_id uuid, p_user_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  -- Either side may end it. An affiliation that only the college can leave
  -- is not consent, it is a contract.
  if not (public.is_institution_owner(p_institution_id) or v_uid = p_user_id) then
    raise exception 'FORBIDDEN: only an owner, or the teacher themselves';
  end if;

  update public.institution_mentors
     set status = 'removed', responded_at = now()
   where institution_id = p_institution_id and user_id = p_user_id
     and status in ('invited', 'active');
  if not found then raise exception 'NOT_FOUND: no active affiliation'; end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'institution.mentor_removed', 'institution', p_institution_id,
          jsonb_build_object('userId', p_user_id, 'byThemselves', v_uid = p_user_id));
end; $$;

-- ── 3. The delegation queue ────────────────────────────────────────────

create or replace function public.delegation_requests_for_institution(p_institution_id uuid)
returns table (
  id uuid, mentor_id uuid, mentor_name text, status text,
  request_reason text, requested_at timestamptz,
  decision_reason text, decided_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select r.id, r.mentor_id, p.full_name, r.status,
         r.request_reason, r.created_at,
         -- The decision reason IS shown to the institution: 158 requires ten
         -- characters of it precisely because they read it. Withholding it
         -- would make the requirement pointless.
         r.decision_reason, r.decided_at
    from public.refund_policy_delegation_requests r
    join public.profiles p on p.id = r.mentor_id
   where r.institution_id = p_institution_id
     and public.is_institution_admin(p_institution_id)
   order by r.created_at desc;
$$;

create or replace function public.admin_delegation_requests(p_status text default 'pending')
returns table (
  id uuid, institution_id uuid, institution_name text, institution_verified boolean,
  mentor_id uuid, mentor_name text, mentor_title text,
  status text, request_reason text, requested_by_name text, requested_at timestamptz,
  mentor_can_set_policy boolean
)
language sql stable security definer set search_path = public as $$
  select r.id, r.institution_id, i.name, i.verified_at is not null,
         r.mentor_id, mp_p.full_name, mp.verified_title,
         r.status, r.request_reason, rb.full_name, r.created_at,
         -- ⚠️  WHAT THE GRANT ALREADY SAYS. Staff about to approve need to
         --     know it is already granted, or the queue produces duplicate
         --     approvals that each write an audit row saying they changed
         --     something.
         coalesce((
           select g.can_set_policy from public.refund_grants g
            where g.scope = 'mentor' and g.subject_id = r.mentor_id
         ), false)
    from public.refund_policy_delegation_requests r
    join public.institutions i on i.id = r.institution_id
    join public.profiles mp_p on mp_p.id = r.mentor_id
    left join public.mentor_profiles mp on mp.user_id = r.mentor_id
    left join public.profiles rb on rb.id = r.requested_by
   where (public.has_scope('finance') or public.has_scope('platform'))
     and (p_status is null or r.status = p_status)
   order by r.created_at;
$$;

/** An institution withdraws its own request before anybody decides. */
create or replace function public.withdraw_refund_policy_delegation(p_request_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_inst uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select institution_id into v_inst
    from public.refund_policy_delegation_requests where id = p_request_id;
  if v_inst is null then raise exception 'NOT_FOUND'; end if;
  if not public.is_institution_owner(v_inst) then
    raise exception 'FORBIDDEN: only an owner';
  end if;

  update public.refund_policy_delegation_requests
     set status = 'withdrawn', decided_at = now()
   where id = p_request_id and status = 'pending';
  if not found then raise exception 'CONFLICT: that request is already decided'; end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'refund.delegation_withdrawn', 'refund_policy_delegation_request',
          p_request_id, jsonb_build_object('institutionId', v_inst));
end; $$;

-- ── 4. Per-class terms in a cohort: the negotiation itself ─────────────

/**
 * ⚠️  THE TABLE HAD NO WRITER AT ALL. 158 created `cohort_class_terms`, wrote
 *     a five-state machine to describe it, and shipped nothing that could
 *     insert a row — so `cohort_class_terms_state` returned `not_proposed`
 *     for every class in the product, permanently, and the external-mentor
 *     case was undeliverable.
 *
 * ⚠️  PROPOSING COUNTS AS AGREEING, FOR THE PROPOSER ONLY. Anything else
 *     produces a state where somebody has to confirm terms they just wrote,
 *     which reads as a bug and gets clicked through without being read.
 */
create or replace function public.propose_cohort_class_terms(
  p_cohort_id uuid, p_session_id uuid, p_tier text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_mentor uuid;
  v_is_mentor boolean;
  v_is_institution boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_tier not in ('flexible','standard','strict') then
    raise exception 'VALIDATION_FAILED: tier must be flexible, standard or strict';
  end if;
  if not exists (
    select 1 from public.cohort_sessions
     where cohort_id = p_cohort_id and session_id = p_session_id
  ) then
    raise exception 'NOT_FOUND: that class is not attached to that cohort';
  end if;

  select mentor_id into v_mentor from public.sessions where id = p_session_id;
  v_is_mentor := v_mentor = v_uid;
  v_is_institution := public.can_admin_cohort(p_cohort_id);

  if not (v_is_mentor or v_is_institution) then
    raise exception 'FORBIDDEN: only the class partner or the cohort administrators';
  end if;

  insert into public.cohort_class_terms
    (cohort_id, session_id, proposed_tier, proposed_by,
     mentor_agreed_at, institution_agreed_at)
  values (p_cohort_id, p_session_id, p_tier, v_uid,
          case when v_is_mentor then now() end,
          case when v_is_institution then now() end)
  on conflict (cohort_id, session_id) do update
     set proposed_tier = excluded.proposed_tier,
         proposed_by = excluded.proposed_by,
         -- ⚠️  A NEW PROPOSAL CLEARS BOTH AGREEMENTS. Keeping the other
         --     side's tick would carry consent given for DIFFERENT terms
         --     onto these ones, which is the worst possible bug in a
         --     negotiation — and it clears the escalation too, because a
         --     fresh proposal is what an escalation was waiting for.
         mentor_agreed_at = excluded.mentor_agreed_at,
         institution_agreed_at = excluded.institution_agreed_at,
         escalated_at = null, escalated_by = null,
         updated_at = now()
   -- ⚠️  UNQUALIFIED TABLE NAME. Inside `on conflict do update` the target is
   --     referenced by its bare name (or `excluded`); a schema-qualified
   --     `public.cohort_class_terms.arbitrated_tier` is a syntax error there.
   --     Caught by reading it back rather than by running it, which is the
   --     only review this file has had — see the note on 165 in STATUS.
   where cohort_class_terms.arbitrated_tier is null;

  -- FOUND is false when the conflict fired and the WHERE excluded the row,
  -- i.e. exactly when staff have already settled it. True on a fresh insert.
  if not found then
    raise exception 'CONFLICT: staff have already arbitrated these terms';
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.class_terms_proposed', 'session', p_session_id,
          jsonb_build_object('cohortId', p_cohort_id, 'tier', p_tier,
                             'as', case when v_is_mentor then 'mentor' else 'institution' end));

  return public.cohort_class_terms_state(p_cohort_id, p_session_id);
end; $$;

create or replace function public.agree_cohort_class_terms(
  p_cohort_id uuid, p_session_id uuid
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_mentor uuid;
  v_is_mentor boolean;
  v_is_institution boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select mentor_id into v_mentor from public.sessions where id = p_session_id;
  v_is_mentor := v_mentor = v_uid;
  v_is_institution := public.can_admin_cohort(p_cohort_id);
  if not (v_is_mentor or v_is_institution) then
    raise exception 'FORBIDDEN: only the class partner or the cohort administrators';
  end if;

  update public.cohort_class_terms
     set mentor_agreed_at = case when v_is_mentor then now() else mentor_agreed_at end,
         institution_agreed_at =
           case when v_is_institution then now() else institution_agreed_at end,
         updated_at = now()
   where cohort_id = p_cohort_id and session_id = p_session_id
     and arbitrated_tier is null;
  if not found then raise exception 'NOT_FOUND: nothing proposed, or already arbitrated'; end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.class_terms_agreed', 'session', p_session_id,
          jsonb_build_object('cohortId', p_cohort_id,
                             'as', case when v_is_mentor then 'mentor' else 'institution' end));

  return public.cohort_class_terms_state(p_cohort_id, p_session_id);
end; $$;

/**
 * Either side asks staff to settle it.
 *
 * ⚠️  EITHER SIDE, AND ONLY ON REQUEST. 158's own comment says arbitration is
 *     "never volunteered". A platform that decides a commercial disagreement
 *     nobody asked it to decide has made itself a party to it.
 */
create or replace function public.escalate_cohort_class_terms(
  p_cohort_id uuid, p_session_id uuid, p_reason text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_mentor uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: staff read this before deciding';
  end if;

  select mentor_id into v_mentor from public.sessions where id = p_session_id;
  if not (v_mentor = v_uid or public.can_admin_cohort(p_cohort_id)) then
    raise exception 'FORBIDDEN: only the class partner or the cohort administrators';
  end if;

  update public.cohort_class_terms
     set escalated_at = now(), escalated_by = v_uid, updated_at = now()
   where cohort_id = p_cohort_id and session_id = p_session_id
     and arbitrated_tier is null;
  if not found then raise exception 'NOT_FOUND: nothing proposed, or already arbitrated'; end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'cohort.class_terms_escalated', 'session', p_session_id, trim(p_reason),
          jsonb_build_object('cohortId', p_cohort_id));

  return 'escalated';
end; $$;

create or replace function public.arbitrate_cohort_class_terms(
  p_cohort_id uuid, p_session_id uuid, p_tier text, p_reason text
) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.has_scope('finance') or public.has_scope('platform')) then
    raise exception 'SCOPE_REQUIRED: finance or platform';
  end if;
  if p_tier not in ('flexible','standard','strict') then
    raise exception 'VALIDATION_FAILED: tier must be flexible, standard or strict';
  end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: both sides read this';
  end if;

  update public.cohort_class_terms
     set arbitrated_tier = p_tier, arbitrated_by = v_uid,
         arbitration_reason = trim(p_reason), updated_at = now()
   where cohort_id = p_cohort_id and session_id = p_session_id
     -- ⚠️  ONLY WHAT WAS ESCALATED. Staff arbitrating a disagreement nobody
     --     brought them is the platform inserting itself into a commercial
     --     relationship between two other parties.
     and escalated_at is not null and arbitrated_tier is null;
  if not found then
    raise exception 'CONFLICT: nothing escalated here, or it is already settled';
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'cohort.class_terms_arbitrated', 'session', p_session_id, trim(p_reason),
          jsonb_build_object('cohortId', p_cohort_id, 'tier', p_tier));

  return 'arbitrated';
end; $$;

/** The staff queue for the above. Escalated and unsettled only. */
create or replace function public.admin_escalated_class_terms()
returns table (
  cohort_id uuid, cohort_name text, institution_name text,
  session_id uuid, session_title text,
  mentor_id uuid, mentor_name text, mentor_is_own_teacher boolean,
  proposed_tier text, proposed_by_name text,
  mentor_agreed boolean, institution_agreed boolean,
  escalated_at timestamptz, escalated_by_name text, escalation_reason text
)
language sql stable security definer set search_path = public as $$
  select t.cohort_id, c.name, i.name,
         t.session_id, s.title,
         s.mentor_id, mp.full_name,
         public.is_institution_mentor(c.institution_id, s.mentor_id),
         t.proposed_tier, pb.full_name,
         t.mentor_agreed_at is not null, t.institution_agreed_at is not null,
         t.escalated_at, eb.full_name,
         -- The reason lives on the audit row, which is append-only and is
         -- therefore the only copy that cannot be edited after the fact.
         (select a.reason from public.audit_log a
           where a.action = 'cohort.class_terms_escalated'
             and a.entity_id = t.session_id::text
           order by a.created_at desc limit 1)
    from public.cohort_class_terms t
    join public.cohorts c on c.id = t.cohort_id
    join public.institutions i on i.id = c.institution_id
    join public.sessions s on s.id = t.session_id
    join public.profiles mp on mp.id = s.mentor_id
    left join public.profiles pb on pb.id = t.proposed_by
    left join public.profiles eb on eb.id = t.escalated_by
   where t.escalated_at is not null and t.arbitrated_tier is null
     and (public.has_scope('finance') or public.has_scope('platform'))
   order by t.escalated_at;
$$;

/**
 * 158's own state function, made deterministic.
 *
 * ⚠️  IT RELIED ON THE ORDER OF A `union all`. The original selects the real
 *     state, then `union all select 'not_proposed'` as a fallback for a
 *     missing row — and a `language sql` scalar function returns the FIRST
 *     row. With two rows and no ORDER BY, "first" is whatever the planner
 *     produces. It will almost always be the first branch, and "almost
 *     always" is not a state machine: the day it flips, every negotiated
 *     class reads `not_proposed` and both sides are asked to agree again to
 *     terms they already agreed to.
 *
 *     `coalesce` over a scalar subquery says the same thing with no ordering
 *     to depend on. Also brings it in line with the mock, which computes the
 *     state directly and could therefore disagree with Postgres.
 */
create or replace function public.cohort_class_terms_state(p_cohort_id uuid, p_session_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when t.arbitrated_tier is not null then 'arbitrated'
      when t.escalated_at is not null then 'escalated'
      when t.mentor_agreed_at is not null and t.institution_agreed_at is not null then 'agreed'
      when t.mentor_agreed_at is null then 'awaiting_mentor'
      else 'awaiting_institution'
    end
      from public.cohort_class_terms t
     where t.cohort_id = p_cohort_id and t.session_id = p_session_id
  ), 'not_proposed');
$$;

comment on function public.cohort_class_terms_state(uuid, uuid) is
  'The state of a per-class terms negotiation. Redeclared by 165: the 158 version depended on the row order of a union all, which a scalar SQL function is not entitled to assume.';

-- ── Grants ─────────────────────────────────────────────────────────────

revoke all on function public.institution_refund_policy_get(uuid) from public, anon;
revoke all on function public.institution_mentor_list(uuid) from public, anon;
revoke all on function public.my_institution_mentor_invites() from public, anon;
revoke all on function public.remove_institution_mentor(uuid, uuid) from public, anon;
revoke all on function public.delegation_requests_for_institution(uuid) from public, anon;
revoke all on function public.admin_delegation_requests(text) from public, anon;
revoke all on function public.withdraw_refund_policy_delegation(uuid) from public, anon;
revoke all on function public.propose_cohort_class_terms(uuid, uuid, text) from public, anon;
revoke all on function public.agree_cohort_class_terms(uuid, uuid) from public, anon;
revoke all on function public.escalate_cohort_class_terms(uuid, uuid, text) from public, anon;
revoke all on function public.arbitrate_cohort_class_terms(uuid, uuid, text, text) from public, anon;
revoke all on function public.admin_escalated_class_terms() from public, anon;

grant execute on function public.institution_refund_policy_get(uuid) to authenticated;
grant execute on function public.institution_mentor_list(uuid) to authenticated;
grant execute on function public.my_institution_mentor_invites() to authenticated;
grant execute on function public.remove_institution_mentor(uuid, uuid) to authenticated;
grant execute on function public.delegation_requests_for_institution(uuid) to authenticated;
grant execute on function public.admin_delegation_requests(text) to authenticated;
grant execute on function public.withdraw_refund_policy_delegation(uuid) to authenticated;
grant execute on function public.propose_cohort_class_terms(uuid, uuid, text) to authenticated;
grant execute on function public.agree_cohort_class_terms(uuid, uuid) to authenticated;
grant execute on function public.escalate_cohort_class_terms(uuid, uuid, text) to authenticated;
grant execute on function public.arbitrate_cohort_class_terms(uuid, uuid, text, text) to authenticated;
grant execute on function public.admin_escalated_class_terms() to authenticated;
