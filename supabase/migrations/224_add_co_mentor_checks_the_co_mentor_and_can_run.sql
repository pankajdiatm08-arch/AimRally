-- 224 - add_co_mentor could never run, and the fix must check the CO-MENTOR.
--
-- 031 called `assert_can_publish_in(p_mentor_id, v_session.vertical_key)`.
-- Only a ONE-argument `assert_can_publish_in(p_domain text)` has ever
-- existed (026, redeclared in 129), so the call raised 42883
-- undefined_function the first time anyone made it: adding a co-teacher has
-- never worked on real Postgres. `create function` validates plpgsql
-- syntactically and never resolves identifiers, so it applied cleanly. The
-- mock driver implements add_co_mentor separately, which is why unit tests
-- stayed green.
--
-- WARNING: DELETING THE FIRST ARGUMENT WOULD BE WORSE THAN THE ERROR. The
-- one-argument gate checks auth.uid(), which in add_co_mentor is the LEAD.
-- It would stop raising and silently check the wrong person, letting a lead
-- add any unverified stranger to a payout split. The intent (031: "every
-- co-mentor must be verified in the session's domain") is to check
-- p_mentor_id, so this adds a helper that applies the 129 rules to a given
-- user, and add_co_mentor calls that.
--
-- Not changed: add_co_mentor writes no audit_log row (it did not in 031
-- either). Adding behaviour on a payout-split path is an owner decision.

create or replace function public.assert_mentor_may_teach_in(
  p_user_id uuid, p_domain text
)
returns void
language plpgsql stable security definer set search_path = public
as $$
begin
  if p_user_id is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- Same order as 129: the restriction applies to every track including
  -- `general`, so it comes before the domain checks.
  if exists (
    select 1 from public.mentor_publishing_restrictions r
     where r.user_id = p_user_id and r.lifted_at is null
  ) then
    raise exception 'PUBLISHING_RESTRICTED: your delivery record is under review, so new classes are paused. Classes you have already sold are unaffected.';
  end if;

  if p_domain = 'general' then
    if not exists (
      select 1 from public.role_memberships m
      where m.user_id = p_user_id and m.role = 'mentor' and m.status = 'active'
    ) then
      raise exception 'VERIFICATION_REQUIRED';
    end if;
    return;
  end if;

  if not public.is_verified_in_domain(p_user_id, p_domain) then
    raise exception 'NOT_VERIFIED_IN_DOMAIN: you are not verified in %', p_domain;
  end if;
end;
$$;

-- It takes an arbitrary user id, so through PostgREST it would be an oracle
-- ("is user X verified in domain Y?") answerable by error versus success.
-- add_co_mentor is security definer and does not need the caller's grant.
revoke all on function public.assert_mentor_may_teach_in(uuid, text)
  from public, anon, authenticated;

do $$
begin
  if has_function_privilege('authenticated', 'public.assert_mentor_may_teach_in(uuid,text)', 'execute')
     or has_function_privilege('anon', 'public.assert_mentor_may_teach_in(uuid,text)', 'execute') then
    raise exception '224: the verification-oracle helper is still executable by a client role';
  end if;
end $$;
comment on function public.assert_mentor_may_teach_in is
  'The 129 publishing gate for a GIVEN user rather than auth.uid(). Internal only: not executable by anon or authenticated, because it would be a verification oracle.';

-- Body is the live definition with exactly one line changed.
create or replace function public.add_co_mentor(
  p_session_id uuid, p_mentor_id uuid, p_share_bps int
) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_session public.sessions%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;
  if p_mentor_id = v_uid then raise exception 'CONFLICT'; end if;

  -- Raises NOT_VERIFIED_IN_DOMAIN if they are not.
  perform public.assert_mentor_may_teach_in(p_mentor_id, v_session.vertical_key);

  insert into public.session_co_mentors (session_id, mentor_id, share_bps, invited_by)
  values (p_session_id, p_mentor_id, p_share_bps, v_uid)
  on conflict (session_id, mentor_id) do update
    set share_bps = excluded.share_bps, declined_at = null;
end;
$$;

-- Probe: CALL it. Rolled back by its own deliberate raise.
do $$
declare
  v_lead   uuid := gen_random_uuid();
  v_right  uuid := gen_random_uuid();
  v_wrong  uuid := gen_random_uuid();
  v_track  text;
  v_other  text;
  v_sess   uuid := gen_random_uuid();
  v_gsess  uuid := gen_random_uuid();
  v_stage  text := 'arrange';
begin
  begin
    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    select v.key into v_other from public.verticals v
     where v.enabled and v.key <> 'general' and v.key <> v_track order by v.key limit 1;
    if v_track is null or v_other is null then
      raise exception 'co-224-probe-skip: fewer than two enabled tracks';
    end if;

    insert into auth.users (id) values (v_lead), (v_right), (v_wrong);
    insert into public.profiles (id, full_name) values
      (v_lead, '224 probe lead'), (v_right, '224 probe right'), (v_wrong, '224 probe wrong')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values
      (v_lead, 'mentor', 'active'), (v_right, 'mentor', 'active'), (v_wrong, 'mentor', 'active')
      on conflict (user_id, role) do nothing;
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_lead, '224 probe qualifier'), (v_right, '224 probe qualifier'), (v_wrong, '224 probe qualifier');
    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_lead, v_track, '224 probe qualifier', 'document'),
      (v_right, v_track, '224 probe qualifier', 'document'),
      (v_wrong, v_other, '224 probe qualifier', 'document');
    insert into public.sessions
      (id, mentor_id, title, vertical_key, price_paise, mode, language,
       scheduled_at, duration_minutes, timezone, floor_learners, capacity, status)
    values
      (v_sess, v_lead, '224 probe class', v_track, 10000, 'video', 'en',
       now() + interval '10 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled'),
      (v_gsess, v_lead, '224 probe general class', 'general', 10000, 'video', 'en',
       now() + interval '30 days', 60, 'Asia/Kolkata', 1, 10, 'scheduled');

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_lead::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_lead::text, 'role', 'authenticated')::text, true);

    -- verified in the session's own domain: allowed
    perform public.add_co_mentor(v_sess, v_right, 3000);
    if not exists (select 1 from public.session_co_mentors c
                    where c.session_id = v_sess and c.mentor_id = v_right) then
      raise exception '224: a co-mentor verified in the track was not recorded';
    end if;

    -- verified only elsewhere: refused. The case that matters.
    begin
      perform public.add_co_mentor(v_sess, v_wrong, 2000);
      raise exception '224: a co-mentor verified in another track was accepted';
    exception when others then
      if sqlerrm not like 'NOT_VERIFIED_IN_DOMAIN%' then raise; end if;
    end;

    -- the open track needs only an active mentor role
    perform public.add_co_mentor(v_gsess, v_wrong, 2000);
    if not exists (select 1 from public.session_co_mentors c
                    where c.session_id = v_gsess and c.mentor_id = v_wrong) then
      raise exception '224: the general track refused an active mentor';
    end if;

    raise exception 'co-224-probe-rollback';
  exception when others then
    if sqlerrm like 'co-224-probe-rollback%' then
      raise notice '224: add_co_mentor ran end to end - allowed twice, refused once - and was rolled back';
    elsif sqlerrm like 'co-224-probe-skip%' then
      raise notice '224: add_co_mentor probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '224: add_co_mentor probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '224:%' then
      raise;
    else
      raise exception '224: add_co_mentor is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

do $$
begin
  if exists (select 1 from public.sessions where title like '224 probe%') then
    raise exception '224: the probe did not roll back - fabricated sessions survive';
  end if;
end $$;