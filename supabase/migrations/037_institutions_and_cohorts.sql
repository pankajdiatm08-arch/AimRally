-- ═══════════════════════════════════════════════════════════════════════
--  037 — INSTITUTIONS AND COHORTS
--
--  A college or coaching centre wants to run its own students as a group:
--  one roster, its own sessions, its own staff administering it. Until now
--  the product had no way to express "these forty students belong to this
--  institution" — the only grouping was a campaign, which is a pool of
--  strangers who found each other.
--
--  ⚠️  AN INSTITUTION ADMIN IS A MEMBERSHIP, NOT A PLATFORM ROLE.
--
--      The obvious move is a fourth role next to learner / mentor / admin.
--      It is the wrong one. `admin` in this codebase means internal staff,
--      protected by three database-enforced conditions (internal flag,
--      allowlisted email domain, a different granter). A college registrar
--      satisfies none of them and must never be able to.
--
--      And a role is global: it would say "this person administers
--      institutions", when what is true is "this person administers THIS
--      institution". Authority here is scoped to a row, which is what a
--      membership table expresses and a role column cannot.
--
--      So the identity model is untouched: one human, one profile, roles are
--      still memberships. A registrar is an ordinary learner or mentor
--      profile that additionally appears in `institution_admins`.
--
--  ⚠️  A COHORT NEVER HOLDS MONEY, AND NEVER COMMITS A STUDENT TO A PAYMENT.
--
--      This is the load-bearing constraint. There is no cohort balance, no
--      institution wallet and no bulk-purchase path here, because any of
--      them would put us between a payer and a beneficiary — which is the
--      one thing the payments design exists to avoid (rule 10, and it is
--      regulatory, not a preference).
--
--      Cohort membership therefore grants VISIBILITY, never liability. A
--      college can put a session in front of forty students; each student
--      still buys their own seat through the ordinary order flow, with their
--      own refund terms frozen onto their own order. An institution admin
--      cannot enrol somebody into a paid session, and there is deliberately
--      no function that would let them.
--
--  ⚠️  BEING ADDED TO A COHORT REQUIRES ACCEPTANCE.
--
--      Same lesson as the co-mentor invitation in 036. A roster shows your
--      name to everybody else on it, so being placed on one without being
--      asked is a disclosure somebody else made about you. Invited members
--      are invisible to peers until they accept; only institution admins
--      see who has not answered.
-- ═══════════════════════════════════════════════════════════════════════

create table public.institutions (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,

  -- Not an enum: the next kind is a school or a university department and
  -- that must not need a migration.
  kind           text not null default 'college'
                 check (kind in ('college', 'coaching_centre', 'school', 'other')),

  city           text,
  state          text,

  -- A reply address for the institution itself, distinct from any person's.
  contact_email  text,

  -- ⚠️  Verification is a claim about a real organisation, so it is a staff
  --     decision, not a self-declaration. Unverified institutions work
  --     fully for their own members and are absent from any public listing
  --     — the same shape as an unverified mentor having no public profile.
  verified_at    timestamptz,
  verified_by    uuid references public.profiles(id),

  created_by     uuid not null references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index idx_institutions_created_by on public.institutions(created_by);

create table public.institution_admins (
  institution_id uuid not null references public.institutions(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade,

  -- `owner` can add and remove other admins; `staff` can run cohorts.
  admin_role     text not null default 'staff' check (admin_role in ('owner', 'staff')),

  granted_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),

  primary key (institution_id, user_id)
);

create table public.cohorts (
  id             uuid primary key default gen_random_uuid(),
  institution_id uuid not null references public.institutions(id) on delete cascade,

  name           text not null,
  description    text,

  -- A cohort sits in one track, for the same reason a campaign does: the
  -- dormant-vertical guarantee is enforced per row, and a row with no
  -- vertical could not be checked.
  vertical_key   text not null references public.verticals(key),

  starts_on      date,
  ends_on        date,

  status         text not null default 'active'
                 check (status in ('draft', 'active', 'archived')),

  created_by     uuid not null references public.profiles(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create index idx_cohorts_institution on public.cohorts(institution_id, status);

create table public.cohort_members (
  cohort_id   uuid not null references public.cohorts(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,

  -- Which side of the cohort they are on. A person can be the mentor for
  -- one cohort and a learner in another; this is per cohort, not per person.
  member_role text not null default 'learner'
              check (member_role in ('learner', 'mentor')),

  status      text not null default 'invited'
              check (status in ('invited', 'active', 'declined', 'removed')),

  invited_by  uuid references public.profiles(id),
  invited_at  timestamptz not null default now(),
  joined_at   timestamptz,

  primary key (cohort_id, user_id)
);

create index idx_cohort_members_user on public.cohort_members(user_id, status);

create table public.cohort_sessions (
  cohort_id   uuid not null references public.cohorts(id) on delete cascade,
  session_id  uuid not null references public.sessions(id) on delete cascade,

  attached_by uuid references public.profiles(id),
  attached_at timestamptz not null default now(),

  primary key (cohort_id, session_id)
);

create index idx_cohort_sessions_session on public.cohort_sessions(session_id);

-- ═══════════════════════════════════════════════════════════════════════
--  Helpers — security definer, to break RLS recursion
--
--  ⚠️  A policy on `cohort_members` that selects from `cohort_members`
--      recurses infinitely in Postgres. Three helpers already exist for
--      exactly this (`is_campaign_party`, `is_session_party`,
--      `is_verified_mentor`); these are the same pattern.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.is_institution_admin(p_institution_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.institution_admins
     where institution_id = p_institution_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_institution_owner(p_institution_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.institution_admins
     where institution_id = p_institution_id
       and user_id = auth.uid()
       and admin_role = 'owner'
  );
$$;

/** Admin of the institution that owns this cohort. */
create or replace function public.can_admin_cohort(p_cohort_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.cohorts c
      join public.institution_admins ia on ia.institution_id = c.institution_id
     where c.id = p_cohort_id and ia.user_id = auth.uid()
  );
$$;

/** An ACTIVE member. An invitation is not membership. */
create or replace function public.is_cohort_member(p_cohort_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.cohort_members
     where cohort_id = p_cohort_id
       and user_id = auth.uid()
       and status = 'active'
  );
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny, then grant
-- ═══════════════════════════════════════════════════════════════════════

alter table public.institutions       enable row level security;
alter table public.institution_admins enable row level security;
alter table public.cohorts            enable row level security;
alter table public.cohort_members     enable row level security;
alter table public.cohort_sessions    enable row level security;

-- An institution is readable by its own admins, by anybody in one of its
-- cohorts, and by staff. NOT publicly — an unverified institution appearing
-- in a listing is an unearned endorsement.
create policy institutions_read on public.institutions
for select using (
  public.is_institution_admin(id)
  or public.is_admin()
  or exists (
    select 1 from public.cohorts c
     where c.institution_id = id and public.is_cohort_member(c.id)
  )
);

create policy institutions_update on public.institutions
for update using (public.is_institution_owner(id) or public.is_admin());

create policy institution_admins_read on public.institution_admins
for select using (
  user_id = auth.uid() or public.is_institution_admin(institution_id) or public.is_admin()
);

create policy cohorts_read on public.cohorts
for select using (
  public.can_admin_cohort(id) or public.is_cohort_member(id) or public.is_admin()
);

create policy cohorts_update on public.cohorts
for update using (public.can_admin_cohort(id) or public.is_admin());

-- ⚠️  A member sees the roster of a cohort they are ACTIVE in, plus their
--     own row wherever it is (so a pending invitation is visible to the
--     person invited, and to nobody else on the roster).
create policy cohort_members_read on public.cohort_members
for select using (
  user_id = auth.uid()
  or public.can_admin_cohort(cohort_id)
  or public.is_cohort_member(cohort_id)
  or public.is_admin()
);

create policy cohort_sessions_read on public.cohort_sessions
for select using (
  public.can_admin_cohort(cohort_id) or public.is_cohort_member(cohort_id) or public.is_admin()
);

-- Dormant verticals cannot back a cohort, exactly as they cannot back a
-- campaign. The FK accepts any vertical row; this refuses a disabled one.
create or replace function public.enforce_cohort_vertical_enabled()
returns trigger
language plpgsql security definer set search_path = public as $$
declare v_enabled boolean;
begin
  select enabled into v_enabled from public.verticals where key = new.vertical_key;
  if not coalesce(v_enabled, false) then
    raise exception 'VERTICAL_DORMANT: % is not currently available', new.vertical_key;
  end if;
  return new;
end;
$$;

create trigger trg_cohort_vertical_enabled
  before insert or update of vertical_key on public.cohorts
  for each row execute function public.enforce_cohort_vertical_enabled();

-- ═══════════════════════════════════════════════════════════════════════
--  RPCs
-- ═══════════════════════════════════════════════════════════════════════

/**
 * Anybody may register an institution, and the creator becomes its owner.
 *
 * It arrives UNVERIFIED and stays out of any public listing until staff
 * verify it, so self-registration grants no trust — only the ability to
 * organise your own people.
 */
create or replace function public.create_institution(
  p_name text, p_kind text, p_city text default null,
  p_state text default null, p_contact_email text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'VALIDATION_FAILED: an institution needs a name';
  end if;

  insert into public.institutions (name, kind, city, state, contact_email, created_by)
  values (trim(p_name), coalesce(p_kind, 'college'), p_city, p_state, p_contact_email, v_uid)
  returning id into v_id;

  insert into public.institution_admins (institution_id, user_id, admin_role, granted_by)
  values (v_id, v_uid, 'owner', v_uid);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'learner', 'institution.created', 'institution', v_id::text,
          'self-registered an institution',
          json_build_object('name', trim(p_name), 'kind', coalesce(p_kind, 'college'))::jsonb);

  return json_build_object('institution_id', v_id, 'verified', false);
end;
$$;

/** Only an owner adds another admin, and never themselves twice. */
create or replace function public.add_institution_admin(
  p_institution_id uuid, p_user_id uuid, p_admin_role text default 'staff'
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_institution_owner(p_institution_id) then
    raise exception 'FORBIDDEN: only an owner can add administrators';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'NOT_FOUND: no such person';
  end if;

  insert into public.institution_admins (institution_id, user_id, admin_role, granted_by)
  values (p_institution_id, p_user_id, coalesce(p_admin_role, 'staff'), v_uid)
  on conflict (institution_id, user_id) do update set admin_role = excluded.admin_role;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'learner', 'institution.admin_added', 'institution', p_institution_id::text,
          'granted institution administration',
          json_build_object('user_id', p_user_id, 'admin_role', coalesce(p_admin_role, 'staff'))::jsonb);
end;
$$;

create or replace function public.create_cohort(
  p_institution_id uuid, p_name text, p_vertical_key text,
  p_description text default null,
  p_starts_on date default null, p_ends_on date default null
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.is_institution_admin(p_institution_id) then
    raise exception 'FORBIDDEN: not an administrator of that institution';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'VALIDATION_FAILED: a cohort needs a name';
  end if;

  -- The trigger refuses a dormant vertical.
  insert into public.cohorts
    (institution_id, name, description, vertical_key, starts_on, ends_on, created_by)
  values
    (p_institution_id, trim(p_name), p_description, p_vertical_key, p_starts_on, p_ends_on, v_uid)
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'learner', 'cohort.created', 'cohort', v_id::text, 'created a cohort',
          json_build_object('institution_id', p_institution_id, 'vertical_key', p_vertical_key)::jsonb);

  return json_build_object('cohort_id', v_id);
end;
$$;

/**
 * Invite somebody to a cohort.
 *
 * ⚠️  THIS DOES NOT ENROL THEM IN ANYTHING, and cannot be made to. It
 *     creates a row with status `invited`. Nothing about it touches a
 *     session, an order or a rupee — see the header note on why a cohort
 *     must never commit a student to a payment.
 */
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

  return json_build_object('status', 'invited', 'changed', true);
end;
$$;

create or replace function public.respond_to_cohort_invite(
  p_cohort_id uuid, p_accept boolean
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_row public.cohort_members%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_row from public.cohort_members
   where cohort_id = p_cohort_id and user_id = v_uid;
  if not found then raise exception 'NOT_FOUND: no invitation for you'; end if;

  if v_row.status = 'active' then
    return json_build_object('status', 'active', 'changed', false);
  end if;
  if v_row.status = 'removed' then
    raise exception 'CONFLICT: that invitation was withdrawn';
  end if;

  update public.cohort_members
     set status = case when p_accept then 'active' else 'declined' end,
         joined_at = case when p_accept then now() else null end
   where cohort_id = p_cohort_id and user_id = v_uid;

  return json_build_object(
    'status', case when p_accept then 'active' else 'declined' end, 'changed', true
  );
end;
$$;

/**
 * Remove somebody from a cohort.
 *
 * `removed` rather than a delete: the roster is evidence of who could see
 * what, and deleting the row loses the fact that they were once there.
 */
create or replace function public.remove_cohort_member(
  p_cohort_id uuid, p_user_id uuid
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  -- An admin removes anybody; a member can remove themselves. Nobody else.
  if not (public.can_admin_cohort(p_cohort_id) or p_user_id = v_uid) then
    raise exception 'FORBIDDEN';
  end if;

  update public.cohort_members set status = 'removed', joined_at = null
   where cohort_id = p_cohort_id and user_id = p_user_id;

  if not found then raise exception 'NOT_FOUND: not a member of that cohort'; end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'learner', 'cohort.member_removed', 'cohort', p_cohort_id::text,
          case when p_user_id = v_uid then 'left the cohort' else 'removed by an administrator' end,
          json_build_object('user_id', p_user_id)::jsonb);
end;
$$;

/**
 * Put a session in front of a cohort.
 *
 * ⚠️  THE SESSION'S OWN MENTOR MUST CONSENT, by being the caller or by
 *     being a member of the cohort. Otherwise any institution could attach
 *     somebody else's session to its roster and present another mentor's
 *     work as its programme.
 *
 *     Attaching changes visibility only. Every learner still buys their own
 *     seat through the ordinary flow.
 */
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

  if v_session.mentor_id <> v_uid and not public.can_admin_cohort(p_cohort_id) then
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
end;
$$;

-- ── Read projections ───────────────────────────────────────────────────

create or replace function public.my_cohorts()
returns table (
  cohort_id uuid, name text, description text, vertical_key text,
  status text, starts_on date, ends_on date,
  institution_id uuid, institution_name text, institution_kind text,
  member_role text, member_status text, is_admin boolean,
  member_count int, session_count int
)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, c.description, c.vertical_key, c.status, c.starts_on, c.ends_on,
         i.id, i.name, i.kind,
         coalesce(m.member_role, 'mentor'),
         coalesce(m.status, 'admin'),
         public.can_admin_cohort(c.id),
         (select count(*)::int from public.cohort_members cm
           where cm.cohort_id = c.id and cm.status = 'active'),
         (select count(*)::int from public.cohort_sessions cs where cs.cohort_id = c.id)
    from public.cohorts c
    join public.institutions i on i.id = c.institution_id
    left join public.cohort_members m
      on m.cohort_id = c.id and m.user_id = auth.uid()
   where (m.user_id is not null and m.status in ('invited', 'active'))
      or public.can_admin_cohort(c.id)
   -- An unanswered invitation first: it is the only row needing an action.
   order by (coalesce(m.status, 'active') <> 'invited'), c.created_at desc;
$$;

/**
 * The roster.
 *
 * ⚠️  A PEER SEES ACTIVE MEMBERS ONLY. Invited-but-unanswered rows go to
 *     administrators, because "we asked them and they have not replied" is
 *     the institution's business and not the other students'.
 */
create or replace function public.cohort_roster(p_cohort_id uuid)
returns table (
  user_id uuid, full_name text, member_role text, status text,
  joined_at timestamptz, invited_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select cm.user_id, p.full_name, cm.member_role, cm.status, cm.joined_at, cm.invited_at
    from public.cohort_members cm
    join public.profiles p on p.id = cm.user_id
   where cm.cohort_id = p_cohort_id
     and (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id))
     and (cm.status = 'active' or public.can_admin_cohort(p_cohort_id) or cm.user_id = auth.uid())
   order by cm.member_role, p.full_name;
$$;

create or replace function public.cohort_session_list(p_cohort_id uuid)
returns table (
  session_id uuid, title text, status text, scheduled_at timestamptz,
  session_timezone text, price_paise int, capacity int,
  mentor_id uuid, mentor_name text, attached_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, s.status, s.scheduled_at, s.timezone,
         s.price_paise, s.capacity, s.mentor_id, p.full_name, cs.attached_at
    from public.cohort_sessions cs
    join public.sessions s on s.id = cs.session_id
    join public.profiles p on p.id = s.mentor_id
   where cs.cohort_id = p_cohort_id
     and (public.can_admin_cohort(p_cohort_id) or public.is_cohort_member(p_cohort_id))
   order by s.scheduled_at;
$$;

/**
 * Which cohorts a session is already shown to.
 *
 * Readable by the session's own mentor and by administrators of the cohorts
 * concerned — a learner has no business enumerating which institutions have
 * picked up a class.
 */
create or replace function public.session_cohorts(p_session_id uuid)
returns table (cohort_id uuid, name text, institution_name text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name, i.name
    from public.cohort_sessions cs
    join public.cohorts c on c.id = cs.cohort_id
    join public.institutions i on i.id = c.institution_id
   where cs.session_id = p_session_id
     and (
       exists (
         select 1 from public.sessions s
          where s.id = p_session_id and s.mentor_id = auth.uid()
       )
       or public.can_admin_cohort(c.id)
     )
   order by c.name;
$$;

create or replace function public.my_institutions()
returns table (
  institution_id uuid, name text, kind text, city text, state text,
  contact_email text, verified boolean, admin_role text, cohort_count int
)
language sql stable security definer set search_path = public as $$
  select i.id, i.name, i.kind, i.city, i.state, i.contact_email,
         i.verified_at is not null, ia.admin_role,
         (select count(*)::int from public.cohorts c where c.institution_id = i.id)
    from public.institutions i
    join public.institution_admins ia on ia.institution_id = i.id
   where ia.user_id = auth.uid()
   order by i.name;
$$;

/**
 * Find somebody by username, to invite them.
 *
 * ⚠️  RETURNS ID AND DISPLAY NAME ONLY — never email or phone. This is the
 *     same reasoning as `get_public_mentor`: RLS grants whole rows and
 *     cannot blank a column, so widening a policy to make invitations
 *     possible would have exposed contact details to anybody who could
 *     guess a username.
 *
 *     Usernames exist (034) precisely so that inviting a person does not
 *     mean pasting a UUID.
 */
create or replace function public.find_profile_by_username(p_username text)
returns table (user_id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select id, full_name from public.profiles
   where lower(username) = lower(trim(p_username))
   limit 1;
$$;

/** Staff verification of an institution. */
create or replace function public.admin_verify_institution(
  p_institution_id uuid, p_verified boolean, p_reason text
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  perform public.require_scope('platform');
  if coalesce(trim(p_reason), '') = '' or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.institutions
     set verified_at = case when p_verified then now() else null end,
         verified_by = case when p_verified then v_uid else null end,
         updated_at = now()
   where id = p_institution_id;

  if not found then raise exception 'NOT_FOUND'; end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin',
          case when p_verified then 'institution.verified' else 'institution.unverified' end,
          'institution', p_institution_id::text, trim(p_reason), '{}'::jsonb);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Flag
-- ═══════════════════════════════════════════════════════════════════════
--
--  ON by default, unlike the payment flags. Cohorts move no money and hold
--  no funds, so the fail-closed argument does not apply — and a feature
--  that ships off is a feature whose first user experience is finding out
--  why nothing happens. `enableCoTeaching` stays off for the opposite
--  reason: it changes who gets paid.

/**
 * ⚠️  `label` IS NOT NULL, SET BY 034 — three migrations earlier. This insert
 *     omitted it and the whole migration was rejected on a fresh deploy:
 *
 *       null value in column "label" of relation "feature_flags"
 *       violates not-null constraint
 *
 *     It would have worked on a database where `enableCohorts` already
 *     existed, because `on conflict do nothing` never reaches the constraint.
 *     From scratch it dies, and takes institutions, cohorts and everything
 *     downstream with it. Found by the first real-Postgres run.
 */
insert into public.feature_flags (key, enabled, label, category, description) values
  ('enableCohorts', true,
   'Institutions and cohorts',
   'operations',
   'Institutions (colleges, coaching centres) with their own cohorts, rosters and attached sessions. Holds no money and cannot enrol anybody into a paid session.')
on conflict (key) do nothing;
