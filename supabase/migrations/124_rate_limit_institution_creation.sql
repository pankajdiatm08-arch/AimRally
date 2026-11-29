-- ═══════════════════════════════════════════════════════════════════════
--  124 — RATE-LIMIT SELF-REGISTERING AN INSTITUTION
--
--  `create_institution` (037) is deliberately self-service: a college or
--  coaching centre registers itself, becomes its own owner, and runs its own
--  cohorts without platform staff in the loop. Staff only VERIFY, which is a
--  trust decision and is already a separate function.
--
--  That is the right design and it leaves one hole: any signed-in account can
--  create institutions without limit. Nothing else about it is weak — an
--  unverified institution is invisible publicly and reaches nobody — but the
--  table is a public write path, and a public write path with no ceiling
--  fills up eventually.
--
--  ⚠️  THREE A DAY, NOT ONE. A real person registering their college does it
--      once; someone administering two campuses legitimately does it twice,
--      and getting the name wrong on the first attempt is normal. A limit
--      that punishes a typo is a limit that generates support mail.
--
--  ⚠️  FAILS CLOSED. `consume_rate_limit` (033) records the hit either way
--      and raises rather than returning false on its own failure, so a
--      limiter that cannot count refuses the write. That is the correct
--      direction for a public path: refusing a legitimate registration is
--      recoverable in a way that an unbounded one is not.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.create_institution(
  p_name text, p_kind text, p_city text default null,
  p_state text default null, p_contact_email text default null
) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_limit json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'VALIDATION_FAILED: an institution needs a name';
  end if;

  v_limit := public.consume_rate_limit('institution_create', v_uid::text, 3, 86400);
  if (v_limit->>'allowed')::boolean is not true then
    raise exception 'RATE_LIMITED: too many institutions registered today';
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
