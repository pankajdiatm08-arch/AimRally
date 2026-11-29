-- ═══════════════════════════════════════════════════════════════════════
--  154 — A BATCH COORDINATOR RUNS THEIR OWN BATCH, NOT EVERY BATCH
-- ═══════════════════════════════════════════════════════════════════════
--  Identified during the institutions review and left open since:
--
--      `can_admin_cohort` resolves to ANY admin of the owning institution.
--      A college with twenty batches and twenty coordinators gives all
--      twenty the run of all twenty — remove a learner from any batch,
--      attach classes anywhere, read every roster.
--
--  That is a least-privilege problem rather than a cosmetic one, because
--  those people can remove learners and read rosters they have no business
--  in. It is also the first thing a real college complains about, and it now
--  matters more than it did: 153 gave cohorts an edit path, which inherited
--  exactly the same over-permission — every coordinator could rename or
--  archive every batch.
--
--  ⚠️  OWNERS KEEP BLANKET ACCESS ON PURPOSE. Somebody has to be able to fix
--      a cohort whose coordinator has left, and an institution with no such
--      person is one resignation away from a batch nobody can administer.
--      `staff` is the role that becomes scoped; `owner` is unchanged.
--
--  ⚠️  THE BACKFILL PRESERVES TODAY'S BEHAVIOUR FOR TODAY'S DATA. Every
--      existing cohort is assigned to whoever created it, so nobody loses a
--      batch they are actually running the moment this lands. Without it,
--      switching the rule would silently strip access from every staff admin
--      of every existing cohort — a migration that "tightens security" by
--      breaking the people already doing the work.
-- ═══════════════════════════════════════════════════════════════════════

-- Plain `create table`, matching the other 199: migrations here are
-- forward-only and numbered, so `if not exists` would only ever mask a
-- migration being run twice — which should fail loudly.
create table public.cohort_admins (
  cohort_id   uuid not null references public.cohorts(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,

  assigned_by uuid references public.profiles(id),
  created_at  timestamptz not null default now(),

  primary key (cohort_id, user_id)
);

comment on table public.cohort_admins is
  'Institution staff explicitly assigned to run one cohort. Owners need no row: they administer every cohort of their institution.';

create index if not exists cohort_admins_user_idx on public.cohort_admins (user_id);

alter table public.cohort_admins enable row level security;

-- Readable by anyone who can already administer the cohort, so a coordinator
-- can see who else runs their batch. Writes go through the RPCs below.
drop policy if exists cohort_admins_read on public.cohort_admins;
create policy cohort_admins_read on public.cohort_admins
  for select using (public.can_admin_cohort(cohort_id));

-- ── The rule itself ─────────────────────────────────────────────────────
--
--  Re-declared, not altered: `can_admin_cohort` is referenced by policies
--  and functions across 037 and everything since, and replacing the body
--  updates all of them at once.

create or replace function public.can_admin_cohort(p_cohort_id uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    -- An owner of the institution administers all of its cohorts.
    select 1
      from public.cohorts c
      join public.institution_admins ia on ia.institution_id = c.institution_id
     where c.id = p_cohort_id
       and ia.user_id = auth.uid()
       and ia.admin_role = 'owner'
  ) or exists (
    -- Staff administer only the cohorts they are assigned to. Still required
    -- to be an admin of the owning institution: an assignment row for
    -- somebody who has since been removed from the institution must not keep
    -- working.
    select 1
      from public.cohort_admins ca
      join public.cohorts c on c.id = ca.cohort_id
      join public.institution_admins ia on ia.institution_id = c.institution_id
                                       and ia.user_id = ca.user_id
     where ca.cohort_id = p_cohort_id
       and ca.user_id = auth.uid()
  );
$$;

-- ── Backfill: nobody loses a batch they are already running ─────────────
insert into public.cohort_admins (cohort_id, user_id, assigned_by)
select c.id, c.created_by, null
  from public.cohorts c
  join public.institution_admins ia
    on ia.institution_id = c.institution_id and ia.user_id = c.created_by
on conflict do nothing;

-- ── Assigning and unassigning ───────────────────────────────────────────

/**
 * Put a member of staff in charge of one cohort.
 *
 * Owner-only, deliberately: if scoped staff could assign each other, any one
 * of them could grant themselves every batch and the rule above would mean
 * nothing.
 */
create or replace function public.assign_cohort_admin(p_cohort_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_institution uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select institution_id into v_institution from public.cohorts where id = p_cohort_id;
  if v_institution is null then raise exception 'NOT_FOUND'; end if;

  if not public.is_institution_owner(v_institution) then
    raise exception 'FORBIDDEN: only an owner can choose who runs a cohort';
  end if;

  -- They must already be staff of this institution. Assigning a stranger to
  -- a cohort would be a second, quieter way to grant institution access.
  if not exists (
    select 1 from public.institution_admins
     where institution_id = v_institution and user_id = p_user_id
  ) then
    raise exception 'NOT_INSTITUTION_STAFF: add them to the institution first';
  end if;

  insert into public.cohort_admins (cohort_id, user_id, assigned_by)
  values (p_cohort_id, p_user_id, v_uid)
  on conflict (cohort_id, user_id) do nothing;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.admin_assigned', 'cohort', p_cohort_id,
          jsonb_build_object('userId', p_user_id, 'institutionId', v_institution));
end; $$;

create or replace function public.remove_cohort_admin(p_cohort_id uuid, p_user_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_institution uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select institution_id into v_institution from public.cohorts where id = p_cohort_id;
  if v_institution is null then raise exception 'NOT_FOUND'; end if;

  if not public.is_institution_owner(v_institution) then
    raise exception 'FORBIDDEN: only an owner can choose who runs a cohort';
  end if;

  delete from public.cohort_admins where cohort_id = p_cohort_id and user_id = p_user_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (v_uid, 'cohort.admin_removed', 'cohort', p_cohort_id,
          jsonb_build_object('userId', p_user_id, 'institutionId', v_institution));
end; $$;

/** Who runs this cohort. Readable by anyone who can administer it. */
create or replace function public.cohort_admin_list(p_cohort_id uuid)
returns table (user_id uuid, full_name text, assigned_at timestamptz)
language sql stable security definer set search_path = public as $$
  select ca.user_id, p.full_name, ca.created_at
    from public.cohort_admins ca
    join public.profiles p on p.id = ca.user_id
   where ca.cohort_id = p_cohort_id
     and public.can_admin_cohort(p_cohort_id)
   order by p.full_name;
$$;

revoke all on function public.assign_cohort_admin(uuid, uuid) from public, anon;
revoke all on function public.remove_cohort_admin(uuid, uuid) from public, anon;
revoke all on function public.cohort_admin_list(uuid) from public, anon;
grant execute on function public.assign_cohort_admin(uuid, uuid) to authenticated, service_role;
grant execute on function public.remove_cohort_admin(uuid, uuid) to authenticated, service_role;
grant execute on function public.cohort_admin_list(uuid) to authenticated, service_role;
