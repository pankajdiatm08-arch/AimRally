-- ═══════════════════════════════════════════════════════════════════════
--  158 — WHO CONTROLS A REFUND, AND WHOSE TERMS GOVERN
-- ═══════════════════════════════════════════════════════════════════════
--  Staff can withhold or delegate refund capability at platform, mentor,
--  mentor-group, institution and institution-group. On top of that sits the
--  question this file exists to answer properly: whose refund terms govern a
--  class shown to a college's students?
--
--  ⚠️  THERE IS NO AUTOMATIC WINNER FOR AN INVITED INDEPENDENT PARTNER, AND
--      AN EARLIER DRAFT OF THIS FILE GOT THAT WRONG.
--
--      That draft made the institution's terms win whenever the class
--      reached its cohort, and fell back to "the stricter of the two" for
--      guests. Both are the platform deciding a commercial disagreement
--      between two parties who each have a legitimate say.
--
--      The rule is instead:
--
--        · the college's OWN teacher — the institution holds refund rights
--          by default. It is their programme, their students, their
--          published fee rules.
--
--        · an INVITED independent partner — both sides may set their own
--          terms, and neither is overridden. They must AGREE which applies
--          before the class reaches the students, or either may ask staff to
--          arbitrate. Up to them.
--
--      A disagreement is therefore a STATE, not an error: `awaiting_mentor`,
--      `awaiting_institution`, `escalated`. Resolving it by silently picking
--      a winner would hide a commercial dispute inside a database default.
--
--  ⚠️  DELEGATION TO AN OWN TEACHER IS COLLEGE-REQUESTED AND STAFF-APPROVED,
--      IN THAT ORDER. A college that wants its own teacher to set their own
--      terms asks; staff approve. Staff do not hand it out unasked — the
--      institution carries the consequence with its students — and a college
--      cannot grant it to itself, or the default would mean nothing.
--
--  ⚠️  THE MANDATORY NON-DELIVERY REFUND IS OUTSIDE ALL OF THIS. Nothing
--      here gates `auto_refund_session`. `enableAutoRefunds` is a guardrail,
--      "a mandatory learner-protection invariant"; a class that did not
--      happen is refunded whatever any grant, agreement or dispute says.
--      Otherwise switching refunds off would let money be kept for a class
--      nobody taught.
-- ═══════════════════════════════════════════════════════════════════════

-- ── A college's own teachers, with their consent ────────────────────────
--
--  ⚠️  A COLLEGE MAY NOT SIMPLY DECLARE SOMEBODY THEIRS. Affiliation moves
--      refund rights, so a one-sided claim would be a way to take over an
--      independent partner's terms: invite a well-known mentor, mark them
--      "ours", and their classes are sold on the college's rules. Same
--      consent model as a cohort roster.

create table public.institution_mentors (
  institution_id uuid not null references public.institutions(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade,

  status         text not null default 'invited'
                 check (status in ('invited','active','declined','removed')),

  invited_by     uuid references public.profiles(id),
  invited_at     timestamptz not null default now(),
  responded_at   timestamptz,

  primary key (institution_id, user_id)
);

comment on table public.institution_mentors is
  'Teachers a college claims as its own, WITH their consent. Affiliation decides whose refund terms govern, so a one-sided claim would be a way to seize an independent partner terms.';

create index institution_mentors_user_idx on public.institution_mentors (user_id);

alter table public.institution_mentors enable row level security;

drop policy if exists institution_mentors_read on public.institution_mentors;
create policy institution_mentors_read on public.institution_mentors
  for select using (user_id = auth.uid() or public.is_institution_admin(institution_id));

create or replace function public.invite_institution_mentor(
  p_institution_id uuid, p_user_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_institution_owner(p_institution_id) then
    raise exception 'FORBIDDEN: only an owner claims a teacher as the institution own';
  end if;
  -- An institution cannot confer teaching standing the platform has not
  -- verified; the claim would otherwise be a back door around verification.
  if not public.is_verified_mentor(p_user_id) then
    raise exception 'VERIFICATION_PENDING: that person is not a verified partner';
  end if;

  insert into public.institution_mentors (institution_id, user_id, invited_by)
  values (p_institution_id, p_user_id, v_uid)
  on conflict (institution_id, user_id) do update
     set status = case when institution_mentors.status = 'active' then 'active' else 'invited' end,
         invited_by = v_uid, invited_at = now(), responded_at = null;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'institution.mentor_invited', 'institution', p_institution_id,
          jsonb_build_object('userId', p_user_id));
end; $$;

create or replace function public.respond_institution_mentor(
  p_institution_id uuid, p_accept boolean
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  update public.institution_mentors
     set status = case when p_accept then 'active' else 'declined' end,
         responded_at = now()
   where institution_id = p_institution_id and user_id = v_uid and status = 'invited';
  if not found then raise exception 'NOT_FOUND: no open invitation'; end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid,
          case when p_accept then 'institution.mentor_accepted' else 'institution.mentor_declined' end,
          'institution', p_institution_id, jsonb_build_object('userId', v_uid));
end; $$;

create or replace function public.is_institution_mentor(p_institution_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.institution_mentors
     where institution_id = p_institution_id and user_id = p_user_id and status = 'active'
  );
$$;

-- ── Groups, so one staff grant can cover many subjects ──────────────────

create table public.refund_subject_groups (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('mentor','institution')),
  name       text not null check (length(trim(name)) between 2 and 120),
  created_by uuid not null references public.profiles(id),
  reason     text not null check (length(trim(reason)) >= 10),
  created_at timestamptz not null default now()
);

comment on table public.refund_subject_groups is
  'A named set of mentors or institutions so one grant covers many. Kind is fixed at creation: the two resolve at different points and mixing them would make precedence meaningless.';

create table public.refund_subject_group_members (
  group_id   uuid not null references public.refund_subject_groups(id) on delete cascade,
  subject_id uuid not null references public.profiles(id) on delete cascade,
  added_by   uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (group_id, subject_id)
);

alter table public.refund_subject_groups enable row level security;
alter table public.refund_subject_group_members enable row level security;

-- Staff only: a grouping used to withhold a capability is not something the
-- subject gets to enumerate.
drop policy if exists refund_groups_staff_read on public.refund_subject_groups;
create policy refund_groups_staff_read on public.refund_subject_groups
  for select using (public.has_scope('finance') or public.has_scope('platform'));

drop policy if exists refund_group_members_staff_read on public.refund_subject_group_members;
create policy refund_group_members_staff_read on public.refund_subject_group_members
  for select using (public.has_scope('finance') or public.has_scope('platform'));

-- ── Staff capability matrix ─────────────────────────────────────────────

create table public.refund_grants (
  id             uuid primary key default gen_random_uuid(),

  scope          text not null check (scope in
                   ('platform','mentor','mentor_group','institution','institution_group')),
  subject_id     uuid,

  -- False hides every refund control from the subject. Does NOT touch the
  -- non-delivery guardrail.
  can_initiate   boolean not null default true,

  -- Whether this subject may set refund terms at all. For an institution's
  -- own teacher this is what the college requests on their behalf below.
  can_set_policy boolean not null default false,

  allowed_tiers  text[],

  /**
   * ⚠️  THESE TWO WERE ADDED BY 159 AND USED BY 158, WHICH CANNOT WORK.
   *
   *     `set_refund_grant` and `refund_grant_list` in this very file read
   *     `default_refund_rail` and `allow_learner_rail_choice`, and 159 was
   *     what created them — one migration later. On a fresh deploy 158 died
   *     with `column g.default_refund_rail does not exist`, taking 159, 163
   *     and 165 down with it: the whole store-credit rail and every screen
   *     built on it.
   *
   *     It never showed up because the mock driver has no column list to
   *     violate, and because 158 and 159 were written in the same sitting
   *     against a database that only ever existed in CSV files.
   *
   *     Declared here, where the columns are actually used. 159's
   *     `add column if not exists` becomes a no-op rather than a
   *     contradiction — see the note there.
   *
   *     Two columns rather than one enum, deliberately: a single
   *     `cash | credit | learner_choice` cannot express "credit by default,
   *     but cash if they ask", which is the case that matters in practice.
   *     Null on either means inherit from the next scope up.
   */
  default_refund_rail text
    check (default_refund_rail in ('cash','credit')),
  allow_learner_rail_choice boolean,

  set_by         uuid not null references public.profiles(id),
  reason         text not null check (length(trim(reason)) >= 10),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint refund_grants_subject_shape
    check ((scope = 'platform' and subject_id is null)
        or (scope <> 'platform' and subject_id is not null))
);

-- One row per subject: a second would make precedence ambiguous, and "which
-- of these two applies" is not a question anybody should answer at refund
-- time.
create unique index refund_grants_platform_unique
  on public.refund_grants ((true)) where scope = 'platform';
create unique index refund_grants_subject_unique
  on public.refund_grants (scope, subject_id) where subject_id is not null;

alter table public.refund_grants enable row level security;

drop policy if exists refund_grants_staff_read on public.refund_grants;
create policy refund_grants_staff_read on public.refund_grants
  for select using (public.has_scope('finance') or public.has_scope('platform'));

/**
 * Set or replace one grant.
 *
 * ⚠️  `finance` OR `platform`, NOT merely `admin`. Being staff is not the
 *     same as being allowed to decide who may move money — a verification
 *     reviewer must not be able to.
 *
 * ⚠️  ONE ROW PER SUBJECT, ENFORCED BY THE UNIQUE INDEXES ABOVE. This
 *     upserts rather than inserting, because two rows for one subject would
 *     make precedence ambiguous and "which of these applies" is not a
 *     question anybody should answer at refund time.
 */
create or replace function public.set_refund_grant(
  p_scope           text,
  p_subject_id      uuid,
  p_can_initiate    boolean,
  p_can_set_policy  boolean,
  p_allowed_tiers   text[],
  p_default_rail    text,
  p_learner_choice  boolean,
  p_reason          text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.has_scope('finance') or public.has_scope('platform')) then
    raise exception 'SCOPE_REQUIRED: finance or platform';
  end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: these rows withhold capability from named people - say why';
  end if;
  if (p_scope = 'platform') <> (p_subject_id is null) then
    raise exception 'VALIDATION_FAILED: only the platform row has no subject';
  end if;

  insert into public.refund_grants
    (scope, subject_id, can_initiate, can_set_policy, allowed_tiers,
     default_refund_rail, allow_learner_rail_choice, set_by, reason)
  values
    (p_scope, p_subject_id, p_can_initiate, p_can_set_policy, p_allowed_tiers,
     nullif(trim(coalesce(p_default_rail,'')),''), p_learner_choice, v_uid, trim(p_reason))
  on conflict (scope, subject_id) where subject_id is not null
    do update set can_initiate = excluded.can_initiate,
                  can_set_policy = excluded.can_set_policy,
                  allowed_tiers = excluded.allowed_tiers,
                  default_refund_rail = excluded.default_refund_rail,
                  allow_learner_rail_choice = excluded.allow_learner_rail_choice,
                  set_by = excluded.set_by,
                  reason = excluded.reason,
                  updated_at = now()
  returning id into v_id;

  -- The platform row has a partial unique index of its own, so its conflict
  -- target differs; handle it separately rather than with a second clause.
  if v_id is null and p_scope = 'platform' then
    update public.refund_grants
       set can_initiate = p_can_initiate, can_set_policy = p_can_set_policy,
           allowed_tiers = p_allowed_tiers,
           default_refund_rail = nullif(trim(coalesce(p_default_rail,'')),''),
           allow_learner_rail_choice = p_learner_choice,
           set_by = v_uid, reason = trim(p_reason), updated_at = now()
     where scope = 'platform'
    returning id into v_id;
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'refund.grant_set', 'refund_grant', v_id, trim(p_reason),
          jsonb_build_object('scope', p_scope, 'subjectId', p_subject_id,
                             'canInitiate', p_can_initiate, 'canSetPolicy', p_can_set_policy,
                             'defaultRail', p_default_rail));
  return v_id;
end; $$;

/** Every grant, for the staff console. */
create or replace function public.refund_grant_list()
returns table (
  id uuid, scope text, subject_id uuid, subject_name text,
  can_initiate boolean, can_set_policy boolean, allowed_tiers text[],
  default_refund_rail text, allow_learner_rail_choice boolean,
  reason text, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select g.id, g.scope, g.subject_id,
         -- One label whichever kind of subject it is, so the console does
         -- not need to know which table to join.
         coalesce(p.full_name, i.name, sg.name, 'Everybody'),
         g.can_initiate, g.can_set_policy, g.allowed_tiers,
         g.default_refund_rail, g.allow_learner_rail_choice,
         g.reason, g.updated_at
    from public.refund_grants g
    left join public.profiles p on p.id = g.subject_id and g.scope = 'mentor'
    left join public.institutions i on i.id = g.subject_id and g.scope = 'institution'
    left join public.refund_subject_groups sg on sg.id = g.subject_id
   where public.has_scope('finance') or public.has_scope('platform')
   order by case g.scope when 'platform' then 0 else 1 end, g.updated_at desc;
$$;

revoke all on function public.set_refund_grant(text, uuid, boolean, boolean, text[], text, boolean, text) from public, anon;
revoke all on function public.refund_grant_list() from public, anon;
grant execute on function public.set_refund_grant(text, uuid, boolean, boolean, text[], text, boolean, text) to authenticated, service_role;
grant execute on function public.refund_grant_list() to authenticated, service_role;

-- ── A college asking for its own teacher to set terms ───────────────────

create table public.refund_policy_delegation_requests (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,
  -- The teacher it is asked for. Must be an ACTIVE affiliated mentor.
  mentor_id      uuid not null references public.profiles(id) on delete cascade,

  status         text not null default 'pending'
                 check (status in ('pending','approved','refused','withdrawn')),

  requested_by   uuid not null references public.profiles(id),
  request_reason text not null check (length(trim(request_reason)) >= 10),

  decided_by     uuid references public.profiles(id),
  decision_reason text,
  decided_at     timestamptz,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.refund_policy_delegation_requests is
  'A college asking staff to let one of its own teachers set their own refund terms. College-initiated and staff-approved, in that order: staff do not hand it out unasked because the institution carries the consequence with its students, and a college cannot grant it to itself or the default would mean nothing.';

create unique index refund_delegation_one_open
  on public.refund_policy_delegation_requests (institution_id, mentor_id)
  where status = 'pending';

alter table public.refund_policy_delegation_requests enable row level security;

drop policy if exists refund_delegation_read on public.refund_policy_delegation_requests;
create policy refund_delegation_read on public.refund_policy_delegation_requests
  for select using (
    mentor_id = auth.uid()
    or public.is_institution_admin(institution_id)
    or public.has_scope('finance') or public.has_scope('platform')
  );

create or replace function public.request_refund_policy_delegation(
  p_institution_id uuid, p_mentor_id uuid, p_reason text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_institution_owner(p_institution_id) then
    raise exception 'FORBIDDEN: only an owner may ask on the institution behalf';
  end if;
  -- Only for their OWN teacher: an institution has no standing to ask for a
  -- capability on behalf of an independent partner, who already has their
  -- own terms and needs nobody's permission.
  if not public.is_institution_mentor(p_institution_id, p_mentor_id) then
    raise exception 'FORBIDDEN: that partner is not one of your own teachers';
  end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: say why, in at least ten characters';
  end if;

  insert into public.refund_policy_delegation_requests
    (institution_id, mentor_id, requested_by, request_reason)
  values (p_institution_id, p_mentor_id, v_uid, trim(p_reason))
  returning id into v_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'refund.delegation_requested', 'institution', p_institution_id, trim(p_reason),
          jsonb_build_object('mentorId', p_mentor_id, 'requestId', v_id));
  return v_id;
end; $$;

/**
 * Staff decide. Approval writes the mentor's own grant row, which is what
 * the resolver reads — the request is the paper trail, the grant is the
 * effect, and keeping them separate means a withdrawn approval leaves a
 * record of having been given.
 */
create or replace function public.decide_refund_policy_delegation(
  p_request_id uuid, p_approve boolean, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_req public.refund_policy_delegation_requests%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not (public.has_scope('finance') or public.has_scope('platform')) then
    raise exception 'SCOPE_REQUIRED: finance or platform';
  end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: the institution reads this decision';
  end if;

  select * into v_req from public.refund_policy_delegation_requests where id = p_request_id;
  if not found then raise exception 'NOT_FOUND'; end if;
  if v_req.status <> 'pending' then raise exception 'ALREADY_REVIEWED'; end if;

  update public.refund_policy_delegation_requests
     set status = case when p_approve then 'approved' else 'refused' end,
         decided_by = v_uid, decision_reason = trim(p_reason),
         decided_at = now(), updated_at = now()
   where id = p_request_id;

  if p_approve then
    insert into public.refund_grants
      (scope, subject_id, can_initiate, can_set_policy, set_by, reason)
    values ('mentor', v_req.mentor_id, true, true, v_uid,
            'Delegated at the request of an institution: ' || trim(p_reason))
    on conflict (scope, subject_id) where subject_id is not null
      do update set can_set_policy = true, set_by = v_uid,
                    reason = 'Delegated at the request of an institution: ' || trim(p_reason),
                    updated_at = now();
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid,
          case when p_approve then 'refund.delegation_approved' else 'refund.delegation_refused' end,
          'institution', v_req.institution_id, trim(p_reason),
          jsonb_build_object('mentorId', v_req.mentor_id, 'requestId', p_request_id));
end; $$;

-- ── Agreeing terms with an invited independent partner ──────────────────
--
--  ⚠️  A DISAGREEMENT IS A STATE, NOT AN ERROR. Both parties may set their
--      own terms and neither is overridden, so the class waits until they
--      agree — or until either asks staff to arbitrate. Picking a winner
--      silently would bury a commercial dispute in a database default.

create table public.cohort_class_terms (
  cohort_id           uuid not null references public.cohorts(id) on delete cascade,
  session_id          uuid not null references public.sessions(id) on delete cascade,

  -- The tier being proposed for this class within this cohort.
  proposed_tier       text not null check (proposed_tier in ('flexible','standard','strict')),
  proposed_by         uuid not null references public.profiles(id),

  mentor_agreed_at       timestamptz,
  institution_agreed_at  timestamptz,

  escalated_at        timestamptz,
  escalated_by        uuid references public.profiles(id),
  -- Staff arbitration, only when asked. Never volunteered.
  arbitrated_tier     text check (arbitrated_tier in ('flexible','standard','strict')),
  arbitrated_by       uuid references public.profiles(id),
  arbitration_reason  text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  primary key (cohort_id, session_id)
);

comment on table public.cohort_class_terms is
  'Which refund terms an invited independent partner and an institution have agreed for one class. Unresolved is a state - awaiting one side, or escalated to staff - because neither party overrides the other.';

alter table public.cohort_class_terms enable row level security;

drop policy if exists cohort_class_terms_read on public.cohort_class_terms;
create policy cohort_class_terms_read on public.cohort_class_terms
  for select using (
    public.can_admin_cohort(cohort_id)
    or exists (select 1 from public.sessions s where s.id = session_id and s.mentor_id = auth.uid())
    or public.has_scope('finance') or public.has_scope('platform')
  );

/** Where a class stands between the two parties. */
create or replace function public.cohort_class_terms_state(p_cohort_id uuid, p_session_id uuid)
returns text
language sql stable security definer set search_path = public as $$
  select case
    when t.cohort_id is null then 'not_proposed'
    when t.arbitrated_tier is not null then 'arbitrated'
    when t.escalated_at is not null then 'escalated'
    when t.mentor_agreed_at is not null and t.institution_agreed_at is not null then 'agreed'
    when t.mentor_agreed_at is null then 'awaiting_mentor'
    else 'awaiting_institution'
  end
    from public.cohort_class_terms t
   where t.cohort_id = p_cohort_id and t.session_id = p_session_id
   union all
  select 'not_proposed'
   where not exists (
     select 1 from public.cohort_class_terms
      where cohort_id = p_cohort_id and session_id = p_session_id
   )
  limit 1;
$$;

-- ── Resolving whose terms govern ────────────────────────────────────────

/**
 * ⚠️  `agreement_required` IS A REAL ANSWER, NOT A MISSING ONE. For an
 *     invited independent partner the platform does not choose: the caller
 *     is told to look at `cohort_class_terms`, where the two sides either
 *     agree or escalate.
 */
create or replace function public.refund_terms_owner(p_session_id uuid, p_cohort_id uuid)
returns table (owner text, institution_id uuid, detail text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_institution uuid;
  v_mentor uuid;
  v_delegated boolean;
begin
  select c.institution_id into v_institution from public.cohorts c where c.id = p_cohort_id;
  select s.mentor_id into v_mentor from public.sessions s where s.id = p_session_id;

  if v_institution is null or v_mentor is null then
    return query select 'mentor'::text, null::uuid,
      'not a cohort class, so the partner own terms apply'::text;
    return;
  end if;

  if public.is_institution_mentor(v_institution, v_mentor) then
    -- The college's own teacher: institution by default, unless staff have
    -- approved a delegation the college itself asked for.
    select coalesce(g.can_set_policy, false) into v_delegated
      from public.refund_grants g
     where g.scope = 'mentor' and g.subject_id = v_mentor;

    if coalesce(v_delegated, false) then
      return query select 'mentor'::text, v_institution,
        'their own teacher, with a delegation the institution asked for'::text;
    else
      return query select 'institution'::text, v_institution,
        'their own teacher, so the institution terms govern by default'::text;
    end if;
    return;
  end if;

  return query select 'agreement_required'::text, v_institution,
    'an invited independent partner - both sides set their own terms, so they agree or ask staff'::text;
end; $$;

/**
 * The effective staff capability for one subject, and WHICH ROW DECIDED.
 *
 * ⚠️  THE DECIDING ROW IS RETURNED ON PURPOSE. A screen that merely hides a
 *     button leaves somebody asking support why it is missing. "institution:
 *     <id>" lets the UI say "your college has turned this off" — the
 *     difference between a product and a mystery.
 */
create or replace function public.refund_capability(
  p_subject_kind text, p_subject_id uuid
) returns table (
  can_initiate boolean, can_set_policy boolean, allowed_tiers text[], decided_by text
)
language plpgsql stable security definer set search_path = public as $$
declare v_row public.refund_grants%rowtype;
begin
  -- Feature off beats every grant, and takes term-setting with it: a screen
  -- for setting rules that cannot be used is worse than no screen.
  if not public.flag_on_for_me('enableRefunds') then
    return query select false, false, null::text[], 'feature_off'::text;
    return;
  end if;
  if p_subject_kind not in ('mentor','institution') then
    raise exception 'VALIDATION_FAILED: a subject is a mentor or an institution';
  end if;

  select * into v_row from public.refund_grants
   where scope = p_subject_kind and subject_id = p_subject_id;
  if found then
    return query select v_row.can_initiate, v_row.can_set_policy, v_row.allowed_tiers,
                        (p_subject_kind || ':' || p_subject_id::text);
    return;
  end if;

  select g.* into v_row
    from public.refund_grants g
    join public.refund_subject_group_members m on m.group_id = g.subject_id
    join public.refund_subject_groups sg on sg.id = g.subject_id
   where g.scope = (p_subject_kind || '_group')
     and sg.kind = p_subject_kind
     and m.subject_id = p_subject_id
   -- Two groups: the STRICTER wins. Being added to a restricting group must
   -- not be undone by also belonging to a permissive one.
   order by g.can_initiate asc, g.can_set_policy asc
   limit 1;
  if found then
    return query select v_row.can_initiate, v_row.can_set_policy, v_row.allowed_tiers,
                        ('group:' || v_row.subject_id::text);
    return;
  end if;

  select * into v_row from public.refund_grants where scope = 'platform';
  return query select coalesce(v_row.can_initiate, true), coalesce(v_row.can_set_policy, false),
                      v_row.allowed_tiers, 'platform'::text;
end; $$;

revoke all on function public.invite_institution_mentor(uuid, uuid) from public, anon;
revoke all on function public.respond_institution_mentor(uuid, boolean) from public, anon;
revoke all on function public.is_institution_mentor(uuid, uuid) from public, anon;
revoke all on function public.request_refund_policy_delegation(uuid, uuid, text) from public, anon;
revoke all on function public.decide_refund_policy_delegation(uuid, boolean, text) from public, anon;
revoke all on function public.cohort_class_terms_state(uuid, uuid) from public, anon;
revoke all on function public.refund_terms_owner(uuid, uuid) from public, anon;
revoke all on function public.refund_capability(text, uuid) from public, anon;

grant execute on function public.invite_institution_mentor(uuid, uuid) to authenticated, service_role;
grant execute on function public.respond_institution_mentor(uuid, boolean) to authenticated, service_role;
grant execute on function public.is_institution_mentor(uuid, uuid) to authenticated, service_role;
grant execute on function public.request_refund_policy_delegation(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.decide_refund_policy_delegation(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.cohort_class_terms_state(uuid, uuid) to authenticated, service_role;
grant execute on function public.refund_terms_owner(uuid, uuid) to authenticated, service_role;
grant execute on function public.refund_capability(text, uuid) to authenticated, service_role;
