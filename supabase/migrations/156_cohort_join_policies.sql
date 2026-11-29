-- ═══════════════════════════════════════════════════════════════════════
--  156 — HOW A COHORT ADMITS PEOPLE
-- ═══════════════════════════════════════════════════════════════════════
--  Until now there was exactly one way onto a roster: an administrator
--  invites one person, by username, and that person accepts. Correct and
--  private, and unusable for a college admitting a batch of sixty.
--
--  This is the design settled on earlier: ONE join surface, several proof
--  requirements behind it, and the institution picks its own — and can
--  change it, with the change applying to FUTURE joins only. Existing
--  members are never disturbed by a policy change.
--
--  ⚠️  THE POLICY CARRIES THE ROLE IT ADMITS. A college can run two side by
--      side: students on an open code, teachers on approval-only. Without
--      this, an open student code would be a way to become a cohort MENTOR,
--      and a cohort mentor is somebody whose classes can be attached to the
--      roster. The role is a property of the door, not of whoever walks
--      through it.
--
--  ⚠️  CAP, EXPIRY AND ROTATION ARE NOT OPTIONAL EXTRAS, and the reason is
--      not the institution's convenience. Once a cohort gates roster-only
--      classes, WE are enforcing that boundary — so a forwarded link
--      defeating it is our problem too, not just theirs. Every policy
--      therefore has a maximum number of uses, an expiry, and can be
--      rotated in one call without disturbing anybody already admitted.
--
--  ⚠️  WHAT THIS FILE DELIBERATELY DOES NOT DO. Two of the planned methods
--      are absent because each needs a real sub-feature underneath and
--      shipping a checkbox for them would be a lie:
--
--        · `email_domain` — restricting to `@college.edu` is only as good
--          as the domain proof. Without a DNS TXT record or a challenge to
--          a role address, anybody can claim any domain. That is its own
--          piece of work.
--        · `phone_roster` / `email_allowlist` — both need the institution
--          to upload a roster first, which is an import surface that does
--          not exist yet.
--
--      The `method` check below already names all five so those land as a
--      new value rather than a new table.
-- ═══════════════════════════════════════════════════════════════════════

create table public.cohort_join_policies (
  id             uuid primary key default gen_random_uuid(),
  cohort_id      uuid not null references public.cohorts(id) on delete cascade,

  -- Only `open_code` and `approval` are honoured by redeem_cohort_join_code
  -- today; the rest are reserved so adding one is a value, not a migration
  -- of this table.
  method         text not null
                 check (method in ('open_code','approval','phone_roster','email_allowlist','email_domain')),

  -- The role this door admits. See the note above on why it belongs here.
  member_role    text not null default 'learner'
                 check (member_role in ('learner','mentor')),

  -- Null for methods that do not use one (approval).
  code           text unique,

  max_uses       int,
  uses           int not null default 0 check (uses >= 0),
  expires_at     timestamptz,
  active         boolean not null default true,

  created_by     uuid not null references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint cohort_join_policies_code_required
    check ((method = 'approval') or (code is not null)),
  constraint cohort_join_policies_max_uses_sane
    check (max_uses is null or max_uses > 0)
);

create index cohort_join_policies_cohort_idx on public.cohort_join_policies (cohort_id);
create index cohort_join_policies_code_idx on public.cohort_join_policies (code) where code is not null;

comment on table public.cohort_join_policies is
  'How a cohort admits people. One surface, several proof requirements; the institution picks. A change applies to future joins only.';

/**
 * Who joined, how, and when.
 *
 * Separate from `cohort_members` because a member row says only that
 * somebody is on the roster. When a policy is later rotated or switched,
 * the question an administrator actually asks is "who came in through the
 * old code" — and the member row cannot answer it.
 */
create table public.cohort_join_events (
  id           uuid primary key default gen_random_uuid(),
  cohort_id    uuid not null references public.cohorts(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  policy_id    uuid references public.cohort_join_policies(id) on delete set null,
  -- Copied, not joined: the policy may be deleted, and "how did they get in"
  -- has to survive that.
  method       text not null,
  member_role  text not null,
  outcome      text not null check (outcome in ('joined','pending_approval','refused')),
  reason       text,
  created_at   timestamptz not null default now()
);

create index cohort_join_events_cohort_idx on public.cohort_join_events (cohort_id, created_at desc);

alter table public.cohort_join_policies enable row level security;
alter table public.cohort_join_events enable row level security;

-- Only people who can administer the cohort may see its doors or its log.
-- A code is a secret; a learner holding one does not get to enumerate the
-- others.
create policy cohort_join_policies_admin_read on public.cohort_join_policies
  for select using (public.can_admin_cohort(cohort_id));

create policy cohort_join_events_admin_read on public.cohort_join_events
  for select using (public.can_admin_cohort(cohort_id));

-- ── Creating and managing a door ────────────────────────────────────────

create or replace function public.create_cohort_join_policy(
  p_cohort_id   uuid,
  p_method      text,
  p_member_role text default 'learner',
  p_max_uses    int default null,
  p_expires_at  timestamptz default null
) returns table (policy_id uuid, code text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_code text;
  v_id   uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (select 1 from public.cohorts where id = p_cohort_id) then
    raise exception 'NOT_FOUND';
  end if;
  if not public.can_admin_cohort(p_cohort_id) then raise exception 'FORBIDDEN'; end if;

  if p_method not in ('open_code','approval') then
    raise exception 'NOT_IMPLEMENTED: % needs a roster or domain proof that does not exist yet', p_method;
  end if;
  if p_member_role not in ('learner','mentor') then
    raise exception 'VALIDATION_FAILED: a door admits learners or mentors';
  end if;
  if p_max_uses is not null and p_max_uses <= 0 then
    raise exception 'VALIDATION_FAILED: a cap of zero admits nobody';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'VALIDATION_FAILED: that expiry is already in the past';
  end if;

  -- Unambiguous alphabet: no O/0, no I/1/L. These get read aloud in a
  -- classroom and typed on a phone.
  if p_method = 'approval' then
    v_code := null;
  else
    v_code := (
      select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',
                               (floor(random() * 30) + 1)::int, 1), '')
        from generate_series(1, 8)
    );
  end if;

  insert into public.cohort_join_policies
    (cohort_id, method, member_role, code, max_uses, expires_at, created_by)
  values
    (p_cohort_id, p_method, p_member_role, v_code, p_max_uses, p_expires_at, v_uid)
  returning id into v_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.join_policy_created', 'cohort', p_cohort_id,
          jsonb_build_object('policyId', v_id, 'method', p_method,
                             'memberRole', p_member_role, 'maxUses', p_max_uses));

  return query select v_id, v_code;
end; $$;

/**
 * Rotate the code without disturbing anybody already admitted.
 *
 * The point of rotation: a link has escaped, and the institution needs the
 * old one dead NOW. Existing members keep their membership — they came in
 * legitimately under the policy that was in force.
 */
create or replace function public.rotate_cohort_join_code(p_policy_id uuid)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_cohort uuid;
  v_method text;
  v_code text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select cohort_id, method into v_cohort, v_method
    from public.cohort_join_policies where id = p_policy_id;
  if v_cohort is null then raise exception 'NOT_FOUND'; end if;
  if not public.can_admin_cohort(v_cohort) then raise exception 'FORBIDDEN'; end if;
  if v_method = 'approval' then
    raise exception 'CONFLICT: an approval queue has no code to rotate';
  end if;

  v_code := (
    select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789',
                             (floor(random() * 30) + 1)::int, 1), '')
      from generate_series(1, 8)
  );

  -- Uses reset with the code: the cap belongs to the code, not to the door.
  update public.cohort_join_policies
     set code = v_code, uses = 0, updated_at = now()
   where id = p_policy_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.join_code_rotated', 'cohort', v_cohort,
          jsonb_build_object('policyId', p_policy_id));

  return v_code;
end; $$;

create or replace function public.set_cohort_join_policy_active(p_policy_id uuid, p_active boolean)
returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_cohort uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  select cohort_id into v_cohort from public.cohort_join_policies where id = p_policy_id;
  if v_cohort is null then raise exception 'NOT_FOUND'; end if;
  if not public.can_admin_cohort(v_cohort) then raise exception 'FORBIDDEN'; end if;

  update public.cohort_join_policies set active = p_active, updated_at = now()
   where id = p_policy_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.join_policy_toggled', 'cohort', v_cohort,
          jsonb_build_object('policyId', p_policy_id, 'active', p_active));
end; $$;

/** The doors on a cohort. Administrators only — a code is a secret. */
create or replace function public.cohort_join_policy_list(p_cohort_id uuid)
returns table (
  policy_id uuid, method text, member_role text, code text,
  max_uses int, uses int, expires_at timestamptz, active boolean, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select p.id, p.method, p.member_role, p.code, p.max_uses, p.uses,
         p.expires_at, p.active, p.created_at
    from public.cohort_join_policies p
   where p.cohort_id = p_cohort_id
     and public.can_admin_cohort(p_cohort_id)
   order by p.created_at desc;
$$;

-- ── Walking through the door ────────────────────────────────────────────

/**
 * Redeem a code.
 *
 * ⚠️  EVERY REFUSAL IS RECORDED, AND EVERY REFUSAL LOOKS THE SAME TO THE
 *     CALLER. A code that is merely expired and a code that never existed
 *     must be indistinguishable, or this becomes an oracle for guessing
 *     other institutions' codes. The administrator sees the real reason in
 *     the join log; the person at the door sees "that code is not valid".
 *
 * ⚠️  ALREADY A MEMBER IS NOT AN ERROR. Somebody who clicks the class link
 *     twice, or who is already on the roster by named invite, should land
 *     where they expected. It consumes no use.
 */
create or replace function public.redeem_cohort_join_code(p_code text)
returns table (cohort_id uuid, outcome text, member_role text)
language plpgsql security definer set search_path = public as $$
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

/** Who came in, how, and when — the question a rotation makes urgent. */
create or replace function public.cohort_join_log(p_cohort_id uuid, p_limit int default 100)
returns table (
  user_id uuid, full_name text, method text, member_role text,
  outcome text, reason text, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select e.user_id, p.full_name, e.method, e.member_role, e.outcome, e.reason, e.created_at
    from public.cohort_join_events e
    join public.profiles p on p.id = e.user_id
   where e.cohort_id = p_cohort_id
     and public.can_admin_cohort(p_cohort_id)
   order by e.created_at desc
   limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function public.create_cohort_join_policy(uuid, text, text, int, timestamptz) from public, anon;
revoke all on function public.rotate_cohort_join_code(uuid) from public, anon;
revoke all on function public.set_cohort_join_policy_active(uuid, boolean) from public, anon;
revoke all on function public.cohort_join_policy_list(uuid) from public, anon;
revoke all on function public.redeem_cohort_join_code(text) from public, anon;
revoke all on function public.cohort_join_log(uuid, int) from public, anon;

grant execute on function public.create_cohort_join_policy(uuid, text, text, int, timestamptz) to authenticated, service_role;
grant execute on function public.rotate_cohort_join_code(uuid) to authenticated, service_role;
grant execute on function public.set_cohort_join_policy_active(uuid, boolean) to authenticated, service_role;
grant execute on function public.cohort_join_policy_list(uuid) to authenticated, service_role;
grant execute on function public.redeem_cohort_join_code(text) to authenticated, service_role;
grant execute on function public.cohort_join_log(uuid, int) to authenticated, service_role;
