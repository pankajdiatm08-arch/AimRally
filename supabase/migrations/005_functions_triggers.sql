-- ═══════════════════════════════════════════════════════════════════════
--  005 — Functions and triggers
--  Business rules that must NEVER be bypassable are enforced here, in the
--  database, not only in application code.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Role helpers (used by RLS policies and by API guards) ─────────────
create or replace function public.has_role(p_role text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.role_memberships
    where user_id = auth.uid() and role = p_role and status = 'active'
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.has_role('admin');
$$;

create or replace function public.active_roles()
returns text[]
language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(role order by role), '{}'::text[])
  from public.role_memberships
  where user_id = auth.uid() and status = 'active';
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ADMIN = INTERNAL STAFF ONLY.
--  Three conditions, all required, all enforced in the database:
--    1. granted_by must be present (never self-created)
--    2. granted_by must not be the same person (never self-granted)
--    3. the target's email domain must be on the allowlist AND the
--       profile must be flagged is_internal
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.is_internal_email(p_email text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.admin_email_domains d
    where p_email is not null
      and lower(p_email) like ('%@' || lower(d.domain))
  );
$$;

create or replace function public.enforce_admin_is_internal()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_email       text;
  v_is_internal boolean;
begin
  if new.role <> 'admin' then
    return new;
  end if;

  if new.granted_by is null then
    raise exception 'admin role requires granted_by - it can never be self-created';
  end if;

  if new.granted_by = new.user_id then
    raise exception 'admin role cannot be self-granted';
  end if;

  select email, is_internal into v_email, v_is_internal
  from public.profiles where id = new.user_id;

  if not coalesce(v_is_internal, false) then
    raise exception 'admin role requires an internal staff profile (is_internal = true)';
  end if;

  if not public.is_internal_email(v_email) then
    raise exception 'admin role requires a company email domain on the allowlist (got %)',
      coalesce(v_email, 'null');
  end if;

  return new;
end;
$$;

create trigger trg_admin_internal_only
  before insert or update on public.role_memberships
  for each row execute function public.enforce_admin_is_internal();

-- ── New user bootstrap: everyone starts as a learner ──────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, new.raw_user_meta_data->>'full_name')
  on conflict (id) do nothing;

  insert into public.role_memberships (user_id, role, status, onboarded_at)
  values (new.id, 'learner', 'active', now())
  on conflict (user_id, role) do nothing;

  insert into public.learner_profiles (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  update public.profiles set active_role = 'learner' where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Verified title is immutable; display title must match it ──────────
--  This is the CCPA protection: a mentor approved as "Qualifier" can
--  never display "Topper". Enforced in Postgres, not in a form validator.
create or replace function public.enforce_verified_title()
returns trigger
language plpgsql
as $$
begin
  if old.verified_title is not null
     and new.verified_title is distinct from old.verified_title then
    raise exception 'verified_title is immutable once set';
  end if;

  if new.verified_title is not null
     and new.display_title is not null
     and new.display_title <> new.verified_title then
    raise exception 'display_title must exactly match verified_title (%)', new.verified_title;
  end if;

  return new;
end;
$$;

create trigger trg_mentor_verified_title
  before update on public.mentor_profiles
  for each row execute function public.enforce_verified_title();

-- ── updated_at maintenance ────────────────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_touch_profiles before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger trg_touch_role_memberships before update on public.role_memberships
  for each row execute function public.touch_updated_at();
create trigger trg_touch_learner_profiles before update on public.learner_profiles
  for each row execute function public.touch_updated_at();
create trigger trg_touch_mentor_profiles before update on public.mentor_profiles
  for each row execute function public.touch_updated_at();
create trigger trg_touch_verticals before update on public.verticals
  for each row execute function public.touch_updated_at();
