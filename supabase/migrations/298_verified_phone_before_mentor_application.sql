-- 298 — A VERIFIED PHONE IS THE MENTOR-APPLICATION PREREQUISITE
--
-- `/join/mentor` already checked the signed-in profile, but the older
-- self-request RPC and the verification form could both reach the same
-- pending mentor state without that check. The prerequisite belongs in the
-- shared authority, not only in one form route.

create or replace function public.request_mentor_role()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_phone_verified boolean;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  if not public.flag_on_for_me('enableMentorRoleSelfRequest') then
    raise exception 'FEATURE_DISABLED';
  end if;

  -- Preserve the established idempotent answer for someone who has already
  -- applied. The phone rule prevents a new pending application; it must not
  -- hide an existing review if a number is later changed or revoked.
  if exists (
    select 1 from public.role_memberships
    where user_id = v_uid and role = 'mentor' and status in ('active','pending')
  ) then
    raise exception 'ROLE_ALREADY_REQUESTED';
  end if;

  select p.phone_verified into v_phone_verified
    from public.profiles p
   where p.id = v_uid;
  if not coalesce(v_phone_verified, false) then
    raise exception 'PHONE_VERIFICATION_REQUIRED';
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

-- A legacy pending submission may predate the request-time rule above. It
-- stays visible and may still be rejected, but it cannot be approved into an
-- active mentor role until its owner verifies their phone. This is deliberately
-- in the approval branch only: review history and correction routes remain
-- available to the applicant and reviewer.
create or replace function public.admin_review_verification(
  p_submission_id uuid,
  p_decision      text,
  p_note          text,
  p_conduct_ack   boolean default false
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid            uuid := auth.uid();
  v_sub            public.verification_submissions%rowtype;
  v_effective_title text;
  v_phone_verified boolean;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  perform public.require_scope('verification');

  if p_decision not in ('approve','reject') then
    raise exception 'VALIDATION_FAILED: decision must be approve or reject';
  end if;

  select * into v_sub
  from public.verification_submissions where id = p_submission_id for update;

  if not found then
    raise exception 'NOT_FOUND: no such submission';
  end if;

  if v_sub.status <> 'pending' then
    raise exception 'ALREADY_REVIEWED';
  end if;

  if not public.can_review_verification(v_sub.user_id) then
    raise exception 'SELF_REVIEW';
  end if;

  if p_decision = 'reject' then
    if p_note is null or length(trim(p_note)) = 0 then
      raise exception 'REASON_REQUIRED';
    end if;

    update public.verification_submissions
       set status = 'rejected', reviewer_id = v_uid,
           reviewer_note = p_note, reviewed_at = now()
     where id = p_submission_id;

    update public.role_memberships
       set status = 'revoked', status_reason = p_note
     where user_id = v_sub.user_id and role = 'mentor' and status = 'pending';

    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, reason)
    values
      (v_uid, 'admin', 'verification.rejected', 'verification_submission',
       p_submission_id::text, p_note);

    return json_build_object('status', 'rejected', 'user_id', v_sub.user_id,
                             'verified_title', null);
  end if;

  if v_sub.service_status = 'serving' and not coalesce(p_conduct_ack, false) then
    raise exception 'ACKNOWLEDGEMENT_REQUIRED';
  end if;

  -- Re-check at the authority that activates a mentor. This closes the
  -- legacy/direct-path gap without changing how rejected submissions work.
  select p.phone_verified into v_phone_verified
    from public.profiles p
   where p.id = v_sub.user_id;
  if not coalesce(v_phone_verified, false) then
    raise exception 'PHONE_VERIFICATION_REQUIRED';
  end if;

  update public.verification_submissions
     set status = 'approved',
         reviewer_id = v_uid,
         reviewer_note = p_note,
         reviewed_at = now(),
         conduct_acknowledged_by =
           case when v_sub.service_status = 'serving' then v_uid else null end,
         conduct_acknowledged_at =
           case when v_sub.service_status = 'serving' then now() else null end
   where id = p_submission_id;

  insert into public.role_memberships
    (user_id, role, status, granted_by, onboarded_at, status_reason)
  values
    (v_sub.user_id, 'mentor', 'active', v_uid, now(), 'verification approved')
  on conflict (user_id, role) do update
    set status = 'active',
        granted_by = v_uid,
        onboarded_at = coalesce(role_memberships.onboarded_at, now()),
        status_reason = 'verification approved',
        updated_at = now();

  insert into public.mentor_profiles (user_id, verified_title, display_title, domain)
  values (v_sub.user_id, v_sub.claimed_title, v_sub.claimed_title, v_sub.vertical_key)
  on conflict (user_id) do update
    set verified_title = coalesce(mentor_profiles.verified_title, excluded.verified_title),
        display_title  = coalesce(mentor_profiles.verified_title, excluded.display_title),
        domain         = coalesce(mentor_profiles.domain, excluded.domain);

  select verified_title into v_effective_title
  from public.mentor_profiles where user_id = v_sub.user_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'verification.approved', 'verification_submission',
     p_submission_id::text, p_note,
     json_build_object(
       'user_id', v_sub.user_id,
       'claimed_title', v_sub.claimed_title,
       'verified_title', v_effective_title,
       'service_status', v_sub.service_status,
       'conduct_acknowledged', v_sub.service_status = 'serving'
     )::jsonb);

  return json_build_object('status', 'approved', 'user_id', v_sub.user_id,
                           'verified_title', v_effective_title);
end;
$$;
