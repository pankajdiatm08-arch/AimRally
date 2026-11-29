-- ═══════════════════════════════════════════════════════════════════════
--  007 — Role and configuration RPCs
--  All role mutations live here as security-definer functions, so clients
--  never insert membership rows directly. Each raises a stable error code
--  the API layer maps to an HTTP status.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Learner requests the mentor role (creates a PENDING membership) ───
create or replace function public.request_mentor_role()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_enabled boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select enabled into v_enabled
  from public.feature_flags where key = 'enableMentorRoleSelfRequest';

  if not coalesce(v_enabled, false) then
    raise exception 'FEATURE_DISABLED';
  end if;

  if exists (
    select 1 from public.role_memberships
    where user_id = v_uid and role = 'mentor' and status in ('active','pending')
  ) then
    raise exception 'ROLE_ALREADY_REQUESTED';
  end if;

  insert into public.role_memberships (user_id, role, status)
  values (v_uid, 'mentor', 'pending')
  on conflict (user_id, role) do update set status = 'pending', updated_at = now();

  insert into public.mentor_profiles (user_id)
  values (v_uid) on conflict (user_id) do nothing;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id)
  values (v_uid, 'learner', 'role.requested', 'role_membership',
          v_uid::text || ':mentor');

  return json_build_object('role', 'mentor', 'status', 'pending');
end;
$$;

-- ── Switch UI context role (validates ACTIVE membership) ──────────────
create or replace function public.switch_active_role(p_role text)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  if not exists (
    select 1 from public.role_memberships
    where user_id = v_uid and role = p_role and status = 'active'
  ) then
    raise exception 'ROLE_NOT_HELD';
  end if;

  update public.profiles set active_role = p_role where id = v_uid;
  return json_build_object('active_role', p_role);
end;
$$;

-- ── Admin grants a role to another user ───────────────────────────────
--  For the admin role, the trigger in 005 additionally enforces that the
--  target is internal staff with an allowlisted company email.
create or replace function public.admin_grant_role(
  p_user_id uuid,
  p_role    text,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'REASON_REQUIRED';
  end if;

  if p_user_id = v_uid and p_role = 'admin' then
    raise exception 'CANNOT_SELF_GRANT';
  end if;

  insert into public.role_memberships
    (user_id, role, status, granted_by, onboarded_at, status_reason)
  values
    (p_user_id, p_role, 'active', v_uid, now(), p_reason)
  on conflict (user_id, role) do update
    set status = 'active', granted_by = v_uid,
        status_reason = p_reason, onboarded_at = coalesce(role_memberships.onboarded_at, now()),
        updated_at = now();

  if p_role = 'admin' then
    insert into public.admin_profiles (user_id, granted_by)
    values (p_user_id, v_uid)
    on conflict (user_id) do nothing;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason)
  values
    (v_uid, 'admin', 'role.granted', 'role_membership',
     p_user_id::text || ':' || p_role, p_reason);

  return json_build_object('user_id', p_user_id, 'role', p_role, 'status', 'active');
end;
$$;

-- ── Admin revokes a role ──────────────────────────────────────────────
create or replace function public.admin_revoke_role(
  p_user_id uuid,
  p_role    text,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare v_uid uuid := auth.uid();
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'REASON_REQUIRED';
  end if;

  if p_user_id = v_uid then
    raise exception 'CANNOT_REVOKE_SELF';
  end if;

  update public.role_memberships
     set status = 'revoked', status_reason = p_reason, updated_at = now()
   where user_id = p_user_id and role = p_role;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason)
  values
    (v_uid, 'admin', 'role.revoked', 'role_membership',
     p_user_id::text || ':' || p_role, p_reason);

  return json_build_object('user_id', p_user_id, 'role', p_role, 'status', 'revoked');
end;
$$;

-- ── Toggle a feature flag or a vertical (admin only, reason required) ─
create or replace function public.admin_set_flag(
  p_scope   text,
  p_key     text,
  p_enabled boolean,
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_old boolean;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'REASON_REQUIRED';
  end if;

  if p_scope = 'flag' then
    select enabled into v_old from public.feature_flags where key = p_key;
    if v_old is null then raise exception 'UNKNOWN_FLAG'; end if;
    update public.feature_flags
       set enabled = p_enabled, updated_by = v_uid, updated_at = now()
     where key = p_key;

  elsif p_scope = 'vertical' then
    select enabled into v_old from public.verticals where key = p_key;
    if v_old is null then raise exception 'UNKNOWN_VERTICAL'; end if;
    update public.verticals
       set enabled = p_enabled, updated_at = now()
     where key = p_key;

  else
    raise exception 'INVALID_SCOPE';
  end if;

  insert into public.flag_audit
    (scope, target_key, old_value, new_value, changed_by, reason)
  values
    (p_scope, p_key, v_old, p_enabled, v_uid, p_reason);

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', p_scope || '.toggled', p_scope, p_key, p_reason,
     json_build_object('old', v_old, 'new', p_enabled)::jsonb);

  return json_build_object('scope', p_scope, 'key', p_key, 'enabled', p_enabled);
end;
$$;

-- ── Separation of duties: an admin may not review their own mentor
--    verification. Used from Sprint 2, defined here with the other rules.
create or replace function public.can_review_verification(p_subject_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_admin() and auth.uid() <> p_subject_user_id;
$$;
