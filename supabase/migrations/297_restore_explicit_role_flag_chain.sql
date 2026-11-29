-- ═══════════════════════════════════════════════════════════════════════
-- 297. Restore the parameterised flag-chain resolver needed by 296.
--
-- 166 correctly removed `flag_chain_on_for_user` when it had no callers.
-- 296 later introduced role-explicit recording-download actions and called
-- it without restoring the function. PL/pgSQL accepts that unresolved call
-- at CREATE FUNCTION time and only fails when a mentor or learner uses the
-- workflow. That made SQL parsing insufficient evidence.
--
-- `feature_flags_for_current_user()` remains the canonical bulk resolver
-- for ordinary request/UI reads. This narrow helper is needed where a
-- security-definer action must resolve a *named*, active role rather than
-- the caller's currently selected profile role. It delegates each rung to
-- the existing `feature_flag_for_user` authority, walks only the declared
-- parent chain, and fails closed on every unreadable or cyclic chain.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.flag_chain_on_for_user(
  p_key text,
  p_user_id uuid,
  p_role text default null
) returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  v_key text := p_key;
  v_on boolean;
  v_depth integer := 0;
begin
  if p_user_id is null or nullif(btrim(coalesce(p_key, '')), '') is null then
    return false;
  end if;

  while v_key is not null loop
    v_depth := v_depth + 1;
    -- A cycle must disable the capability rather than hang a money path.
    if v_depth > 8 then
      return false;
    end if;

    select enabled into v_on
      from public.feature_flag_for_user(v_key, p_user_id, p_role);
    if coalesce(v_on, false) is not true then
      return false;
    end if;

    select parent_key into v_key
      from public.feature_flags
     where key = v_key;
  end loop;

  return true;
exception when others then
  -- Unknown flag, inaccessible user, revoked grant or bad chain: off.
  return false;
end;
$$;

comment on function public.flag_chain_on_for_user(text, uuid, text) is
  '297: role-explicit, hierarchy-aware resolver for security-definer actions. It delegates every rung to feature_flag_for_user and fails closed. Kept narrow because feature_flags_for_current_user is the ordinary bulk/UI resolver.';

revoke all on function public.flag_chain_on_for_user(text, uuid, text) from public, anon;
grant execute on function public.flag_chain_on_for_user(text, uuid, text) to authenticated, service_role;

do $$
begin
  if to_regprocedure('public.flag_chain_on_for_user(text,uuid,text)') is null then
    raise exception '297: explicit-role flag resolver was not created';
  end if;
end;
$$;
