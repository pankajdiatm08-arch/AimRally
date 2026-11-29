-- ═══════════════════════════════════════════════════════════════════════
--  306 — HOW A NEW TUTOR JOINS IS A SETTING; WHAT WAS CHECKED IS A BADGE
-- ═══════════════════════════════════════════════════════════════════════
--
--  Owner decision (27 Nov 2026): no proof is mandatory to teach. Whatever a
--  reviewer has checked is shown as a badge; what nobody checked shows
--  nothing; learners judge the rest. Launch with instant joining for
--  traction, move to a one-tap approval once there are enough tutors, and
--  switch either way in production without a deploy.
--
--  1. `partner_onboarding_settings.mode` — how a new tutor joins:
--       documents  today's rule: the role activates only when a reviewer
--                  approves a document submission (011/298). THE SHIPPED
--                  VALUE: a setting that loosens who may take money ships
--                  closed (rule 7); the owner selects 'instant' in admin.
--       approval   a phone-verified applicant is activated by a reviewer's
--                  one tap, no documents (`admin_approve_partner_application`).
--       instant    a phone-verified applicant is active at once.
--
--  2. `verticals.teaching_proof_required` — per track, off by default. When
--     on (or whenever the mode is 'documents'), teaching in that track needs
--     a live credential exactly as before (026/129/145). `general` stays the
--     open track it always was.
--
--  3. `partner_checks` — one row per thing a reviewer checked (identity,
--     result, work experience, certification, qualification), with the KIND
--     of evidence. The public profile shows the kinds; never the document.
--     Approving a document submission records its checks; every partner
--     approved before 306 is backfilled from their approved submission.
--
--  ⚠️  `is_verified_mentor` NOW MEANS "MAY ACT AS A LEARNING PARTNER". In
--      'documents' mode it is byte-for-byte the old rule (active role AND a
--      checked title). In 'approval'/'instant' an active partner qualifies
--      without one. The BADGE is `mentor_profiles.verified_title` and
--      `partner_checks`, never this function — and no projection anywhere
--      returns this function's value as a label (checked before writing 306).
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. the setting ──────────────────────────────────────────────────────
create table public.partner_onboarding_settings (
  id         boolean primary key default true check (id),
  mode       text not null default 'documents' check (mode in ('documents', 'approval', 'instant')),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

comment on table public.partner_onboarding_settings is
  '306. How a new Learning Partner joins: documents (reviewed submission, the shipped value), approval (one-tap, no documents) or instant (phone-verified). Set only by admin_set_partner_onboarding_mode.';

insert into public.partner_onboarding_settings (id, mode) values (true, 'documents')
on conflict (id) do nothing;

alter table public.partner_onboarding_settings enable row level security;
revoke all on public.partner_onboarding_settings from public, anon, authenticated;

/** The mode in force. A missing row reads as 'documents': closed, never open. */
create or replace function public.partner_onboarding_mode()
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce((select s.mode from public.partner_onboarding_settings s where s.id), 'documents');
$$;

revoke all on function public.partner_onboarding_mode() from public, anon, authenticated;

/**
 * The setting for the app: which wording is true, and what the join page
 * says. Readable by anyone — it is the platform's published rule, not data
 * about a person.
 */
create or replace function public.partner_onboarding_state()
returns json
language sql stable security definer set search_path = public
as $$
  select json_build_object('mode', public.partner_onboarding_mode());
$$;

revoke all on function public.partner_onboarding_state() from public;
grant execute on function public.partner_onboarding_state() to anon, authenticated, service_role;

create or replace function public.admin_set_partner_onboarding_mode(p_mode text, p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_prev   text;
begin
  perform public.require_scope('platform');
  if p_mode is null or p_mode not in ('documents', 'approval', 'instant') then
    raise exception 'VALIDATION_FAILED: choose documents, approval or instant';
  end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why new tutors should join differently';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_FAILED: a reason is at most 500 characters';
  end if;

  select s.mode into v_prev from public.partner_onboarding_settings s where s.id for update;
  if not found then
    insert into public.partner_onboarding_settings (id, mode) values (true, 'documents');
    v_prev := 'documents';
  end if;
  if v_prev = p_mode then
    return json_build_object('mode', p_mode, 'previous', v_prev, 'changed', false);
  end if;

  update public.partner_onboarding_settings
     set mode = p_mode, updated_by = v_uid, updated_at = now()
   where id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'partner_onboarding.mode_set', 'partner_onboarding_settings', 'mode', v_reason,
          jsonb_build_object('before', v_prev, 'after', p_mode));

  return json_build_object('mode', p_mode, 'previous', v_prev, 'changed', true);
end;
$$;

revoke all on function public.admin_set_partner_onboarding_mode(text, text) from public, anon;
grant execute on function public.admin_set_partner_onboarding_mode(text, text) to authenticated, service_role;

-- ── 2. per track: is proof required to teach here? ──────────────────────
alter table public.verticals
  add column if not exists teaching_proof_required boolean not null default false;

comment on column public.verticals.teaching_proof_required is
  '306. When true (or whenever partner_onboarding_mode() is documents), teaching in this track needs a live credential here. Off by default.';

create or replace function public.admin_set_track_teaching_proof(p_key text, p_required boolean, p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_prev   boolean;
begin
  perform public.require_scope('platform');
  if p_required is null then raise exception 'VALIDATION_FAILED: say whether proof is required'; end if;
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why this track''s rule is changing';
  end if;
  if length(v_reason) > 500 then raise exception 'VALIDATION_FAILED: a reason is at most 500 characters'; end if;

  select v.teaching_proof_required into v_prev from public.verticals v where v.key = p_key for update;
  if not found then raise exception 'NOT_FOUND: no such track'; end if;
  if p_key = 'general' and p_required then
    raise exception 'VALIDATION_FAILED: the general track is open by definition';
  end if;
  if v_prev = p_required then
    return json_build_object('key', p_key, 'teaching_proof_required', p_required, 'changed', false);
  end if;

  update public.verticals set teaching_proof_required = p_required where key = p_key;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'track.teaching_proof_set', 'vertical', p_key, v_reason,
          jsonb_build_object('before', v_prev, 'after', p_required));

  return json_build_object('key', p_key, 'teaching_proof_required', p_required, 'changed', true);
end;
$$;

revoke all on function public.admin_set_track_teaching_proof(text, boolean, text) from public, anon;
grant execute on function public.admin_set_track_teaching_proof(text, boolean, text) to authenticated, service_role;

/** Does teaching in this track need a live credential right now? */
create or replace function public.partner_teaching_needs_proof(p_domain text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_domain is distinct from 'general' and (
           public.partner_onboarding_mode() = 'documents'
           or coalesce((select v.teaching_proof_required from public.verticals v where v.key = p_domain), false));
$$;

revoke all on function public.partner_teaching_needs_proof(text) from public, anon, authenticated;

-- ── 3. what a reviewer checked ──────────────────────────────────────────
create table public.partner_checks (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  kind          text not null check (kind in ('identity', 'result', 'work_experience', 'certification', 'qualification')),
  -- What was looked at. Never the document's number or contents (rule 9).
  evidence      text not null check (evidence in (
                  'admit_card', 'government_id', 'video_call', 'result_document',
                  'work_proof', 'certificate', 'degree', 'digilocker_link', 'other')),
  note          text check (note is null or length(note) <= 500),
  checked_by    uuid not null references public.profiles(id),
  checked_at    timestamptz not null default now(),
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles(id),
  revoke_reason text check (revoke_reason is null or length(revoke_reason) between 3 and 500)
);

-- One live check per kind: re-checking replaces, history is kept.
create unique index partner_checks_one_live_kind on public.partner_checks (user_id, kind) where revoked_at is null;

comment on table public.partner_checks is
  '306. What a reviewer has checked about a Learning Partner, and how. The public profile shows the live kinds only; a document is never shown. Written only by admin_record_partner_check / admin_revoke_partner_check / admin_review_verification.';

alter table public.partner_checks enable row level security;
revoke all on public.partner_checks from public, anon, authenticated;
grant select on public.partner_checks to authenticated;

create policy partner_checks_self_or_reviewer_read on public.partner_checks
  for select using (user_id = auth.uid() or public.has_scope('verification'));

create or replace function public.admin_record_partner_check(
  p_user_id  uuid,
  p_kind     text,
  p_evidence text,
  p_note     text default null
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  perform public.require_scope('verification');
  if p_kind is null or p_kind not in ('identity', 'result', 'work_experience', 'certification', 'qualification') then
    raise exception 'VALIDATION_FAILED: unknown check';
  end if;
  if p_evidence is null or p_evidence not in (
       'admit_card', 'government_id', 'video_call', 'result_document',
       'work_proof', 'certificate', 'degree', 'digilocker_link', 'other') then
    raise exception 'VALIDATION_FAILED: unknown evidence';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'VALIDATION_FAILED: a note is at most 500 characters';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user_id) then
    raise exception 'NOT_FOUND: no such person';
  end if;
  if not public.can_review_verification(p_user_id) then raise exception 'SELF_REVIEW'; end if;

  update public.partner_checks
     set revoked_at = now(), revoked_by = v_uid, revoke_reason = 'replaced by a newer check'
   where user_id = p_user_id and kind = p_kind and revoked_at is null;

  insert into public.partner_checks (user_id, kind, evidence, note, checked_by)
  values (p_user_id, p_kind, p_evidence, nullif(btrim(coalesce(p_note, '')), ''), v_uid)
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'admin', 'partner_check.recorded', 'profile', p_user_id::text,
          jsonb_build_object('check_id', v_id, 'kind', p_kind, 'evidence', p_evidence));

  return json_build_object('id', v_id, 'kind', p_kind, 'evidence', p_evidence);
end;
$$;

create or replace function public.admin_revoke_partner_check(p_check_id uuid, p_reason text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_row    public.partner_checks%rowtype;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  perform public.require_scope('verification');
  if v_reason is null or length(v_reason) < 3 then raise exception 'REASON_REQUIRED: say why this check is withdrawn'; end if;
  if length(v_reason) > 500 then raise exception 'VALIDATION_FAILED: a reason is at most 500 characters'; end if;

  select * into v_row from public.partner_checks where id = p_check_id for update;
  if not found then raise exception 'NOT_FOUND: no such check'; end if;
  if v_row.revoked_at is not null then
    return json_build_object('id', p_check_id, 'revoked', true, 'changed', false);
  end if;
  if not public.can_review_verification(v_row.user_id) then raise exception 'SELF_REVIEW'; end if;

  update public.partner_checks
     set revoked_at = now(), revoked_by = v_uid, revoke_reason = v_reason
   where id = p_check_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'partner_check.revoked', 'profile', v_row.user_id::text, v_reason,
          jsonb_build_object('check_id', p_check_id, 'kind', v_row.kind));

  return json_build_object('id', p_check_id, 'revoked', true, 'changed', true);
end;
$$;

revoke all on function public.admin_record_partner_check(uuid, text, text, text) from public, anon;
revoke all on function public.admin_revoke_partner_check(uuid, text) from public, anon;
grant execute on function public.admin_record_partner_check(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.admin_revoke_partner_check(uuid, text) to authenticated, service_role;

/** The live check kinds for a person, for the public profile. Kinds only. */
create or replace function public.partner_check_kinds(p_user_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce(json_agg(c.kind order by c.kind), '[]'::json)
    from public.partner_checks c
   where c.user_id = p_user_id and c.revoked_at is null;
$$;

revoke all on function public.partner_check_kinds(uuid) from public, anon, authenticated;

-- New evidence kinds on the (still optional) document submission.
alter table public.verification_documents drop constraint if exists verification_documents_kind_check;
alter table public.verification_documents add constraint verification_documents_kind_check
  check (kind in ('result', 'government_id', 'sanction_letter', 'admit_card', 'work_proof', 'certificate', 'degree'));

-- Backfill: every approved submission already had its result and ID read
-- by a reviewer (the 011 form required both), so those partners keep what
-- they had, now as named checks.
insert into public.partner_checks (user_id, kind, evidence, checked_by, checked_at, note)
select s.user_id, x.kind, x.evidence, s.reviewer_id, coalesce(s.reviewed_at, now()), 'recorded from the approved submission (306)'
  from public.verification_submissions s
  cross join lateral (values ('identity', 'government_id'), ('result', 'result_document')) as x(kind, evidence)
 where s.status = 'approved' and s.reviewer_id is not null
   and not exists (select 1 from public.partner_checks c
                    where c.user_id = s.user_id and c.kind = x.kind and c.revoked_at is null)
on conflict do nothing;

-- ── 4. the rules, following the setting ─────────────────────────────────
create or replace function public.is_verified_mentor(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.role_memberships r
    where r.user_id = p_user_id and r.role = 'mentor' and r.status = 'active'
  ) and (
    -- 306: in 'documents' mode, exactly 012's rule. Otherwise an active
    -- partner may act as one without a checked title (the badge says what
    -- was checked, not this function).
    public.partner_onboarding_mode() in ('approval', 'instant')
    or exists (
      select 1 from public.mentor_profiles m
      where m.user_id = p_user_id and m.verified_title is not null
    )
  );
$$;

-- 129's body; 306 asks the track's rule before demanding a credential.
create or replace function public.assert_can_publish_in(p_domain text)
returns void
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- ⚠️  BEFORE the domain checks, because it applies to every track
  --     including `general`. Leaving the open track unguarded would make
  --     the restriction trivially avoidable by publishing there instead.
  if exists (
    select 1 from public.mentor_publishing_restrictions
     where user_id = v_uid and lifted_at is null
  ) then
    raise exception 'PUBLISHING_RESTRICTED: your delivery record is under review, so new classes are paused. Classes you have already sold are unaffected.';
  end if;

  if p_domain = 'general' or not public.partner_teaching_needs_proof(p_domain) then
    if not exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = 'mentor' and status = 'active'
    ) then
      raise exception 'VERIFICATION_REQUIRED';
    end if;
    return;
  end if;

  if not public.is_verified_in_domain(v_uid, p_domain) then
    raise exception 'NOT_VERIFIED_IN_DOMAIN: you are not verified in %', p_domain;
  end if;
end;
$$;

-- 265's body; the title and the track credential are asked only where proof is required.
create or replace function public.pool_partner_refusal(p_user_id uuid, p_domain text)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p_user_id is null then 'UNAUTHENTICATED'
    when not exists (select 1 from public.role_memberships r
                      where r.user_id = p_user_id and r.role = 'mentor' and r.status = 'active')
      then 'ROLE_NOT_HELD'
    when public.partner_onboarding_mode() = 'documents'
         and not exists (select 1 from public.mentor_profiles m
                          where m.user_id = p_user_id and m.verified_title is not null)
      then 'VERIFICATION_PENDING'
    when exists (select 1 from public.mentor_publishing_restrictions x
                  where x.user_id = p_user_id and x.lifted_at is null)
      then 'PUBLISHING_RESTRICTED'
    when p_domain = 'general' then null
    when public.partner_teaching_needs_proof(p_domain)
         and not public.is_verified_in_domain(p_user_id, p_domain) then 'NOT_VERIFIED_IN_DOMAIN'
    else null
  end;
$$;

-- 274's body; the checked title is demanded only in 'documents' mode (the
-- track's own rule is `assert_can_publish_in`, called below as before).
create or replace function public.mentor_accept_campaign(
  p_campaign_id uuid,
  p_outline     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_title    text;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- 274. The title first: an applicant's mentor role is PENDING, so asking
  -- about the role first told them they hold none.
  select verified_title into v_title from public.mentor_profiles where user_id = v_uid;
  if v_title is null and public.partner_onboarding_mode() = 'documents' then
    raise exception 'VERIFICATION_PENDING';
  end if;

  if not public.has_role('mentor') then
    raise exception 'ROLE_NOT_HELD';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;

  if v_campaign.status <> 'open_to_mentors' then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  -- 265 (3). The deadline is the predicate, not the sweep: a pool past it
  -- is closed whether or not the cron has run (190's lesson).
  if v_campaign.expires_at <= now() then
    raise exception 'POOL_DEADLINE_PASSED: this pool reached its deadline, so nobody can take it now';
  end if;

  -- 265 (2). Nobody teaches a class they are a seat in.
  if v_campaign.originator_id = v_uid or exists (
       select 1 from public.campaign_members m
        where m.campaign_id = p_campaign_id and m.user_id = v_uid) then
    raise exception 'OWN_POOL: you are in this pool as a learner, so another partner teaches it';
  end if;

  -- 222. Raises NOT_VERIFIED_IN_DOMAIN unless the caller holds a live
  -- credential in THIS pool's track; `general` is the open track.
  perform public.assert_can_publish_in(v_campaign.vertical_key);

  -- 265. Last, so an ineligible partner hears why they are ineligible
  -- first. The route turns this into an offer.
  if public.pool_partner_choice_on() then
    raise exception 'CREATOR_CHOOSES_PARTNER: the person who started this pool chooses its partner - offer to teach it instead';
  end if;

  update public.campaigns
     set status = 'mentor_accepted', mentor_id = v_uid, mentor_outline = p_outline
   where id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'campaign.accepted', 'campaign', p_campaign_id::text,
     json_build_object('per_learner_paise', v_campaign.per_learner_paise)::jsonb);

  return json_build_object(
    'campaign_id',       p_campaign_id,
    'mentor_id',         v_uid,
    'per_learner_paise', v_campaign.per_learner_paise
  );
end;
$$;

-- ── 5. joining: 298's body, plus instant ────────────────────────────────
create or replace function public.request_mentor_role()
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_phone_verified boolean;
  v_prior text;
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

  -- 306. Instant joining, for someone never refused. A person a reviewer
  -- revoked or suspended goes back through review whatever the mode.
  select r.status into v_prior from public.role_memberships r where r.user_id = v_uid and r.role = 'mentor';
  if public.partner_onboarding_mode() = 'instant' and v_prior is null then
    insert into public.role_memberships (user_id, role, status, onboarded_at, status_reason)
    values (v_uid, 'mentor', 'active', now(), 'instant joining (306)');

    insert into public.mentor_profiles (user_id)
    values (v_uid) on conflict (user_id) do nothing;

    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (v_uid, 'learner', 'role.granted_instant', 'role_membership',
            v_uid::text || ':mentor', jsonb_build_object('mode', 'instant'));

    return json_build_object('role', 'mentor', 'status', 'active');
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

/** 'approval' (and 'instant') mode: a reviewer activates a pending applicant without documents. */
create or replace function public.admin_approve_partner_application(p_user_id uuid, p_note text default null)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_phone_verified boolean;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  perform public.require_scope('verification');
  if public.partner_onboarding_mode() = 'documents' then
    raise exception 'CONFLICT: new tutors join with documents right now - approve their submission, or change how new tutors join';
  end if;
  if not public.can_review_verification(p_user_id) then raise exception 'SELF_REVIEW'; end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'VALIDATION_FAILED: a note is at most 500 characters';
  end if;
  if not exists (select 1 from public.role_memberships r
                  where r.user_id = p_user_id and r.role = 'mentor' and r.status = 'pending') then
    raise exception 'NOT_FOUND: no pending application from this person';
  end if;

  select p.phone_verified into v_phone_verified from public.profiles p where p.id = p_user_id;
  if not coalesce(v_phone_verified, false) then
    raise exception 'PHONE_VERIFICATION_REQUIRED';
  end if;

  update public.role_memberships
     set status = 'active', granted_by = v_uid,
         onboarded_at = coalesce(onboarded_at, now()),
         status_reason = 'application approved (306)', updated_at = now()
   where user_id = p_user_id and role = 'mentor' and status = 'pending';

  insert into public.mentor_profiles (user_id) values (p_user_id) on conflict (user_id) do nothing;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'role.application_approved', 'role_membership', p_user_id::text || ':mentor',
          nullif(btrim(coalesce(p_note, '')), ''), jsonb_build_object('mode', public.partner_onboarding_mode()));

  return json_build_object('user_id', p_user_id, 'role', 'mentor', 'status', 'active');
end;
$$;

revoke all on function public.admin_approve_partner_application(uuid, text) from public, anon;
grant execute on function public.admin_approve_partner_application(uuid, text) to authenticated, service_role;

/** The reviewer's queue for 'approval' mode: pending applicants, oldest first. */
create or replace function public.admin_pending_partner_applications()
returns table (user_id uuid, full_name text, username text, phone_verified boolean, requested_at timestamptz,
               has_submission boolean)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  perform public.require_scope('verification');
  return query
    select r.user_id, p.full_name, p.username, coalesce(p.phone_verified, false), r.updated_at,
           exists (select 1 from public.verification_submissions s
                    where s.user_id = r.user_id and s.status = 'pending')
      from public.role_memberships r
      join public.profiles p on p.id = r.user_id
     where r.role = 'mentor' and r.status = 'pending'
     order by r.updated_at asc
     limit 200;
end;
$$;

revoke all on function public.admin_pending_partner_applications() from public, anon;
grant execute on function public.admin_pending_partner_applications() to authenticated, service_role;

/** A reviewer's view of one person's checks, live and withdrawn. */
create or replace function public.admin_partner_checks(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  perform public.require_scope('verification');
  return coalesce((
    select json_agg(json_build_object(
             'id', c.id, 'kind', c.kind, 'evidence', c.evidence, 'note', c.note,
             'checked_at', c.checked_at, 'revoked_at', c.revoked_at, 'revoke_reason', c.revoke_reason)
           order by c.checked_at desc)
      from public.partner_checks c
     where c.user_id = p_user_id), '[]'::json);
end;
$$;

revoke all on function public.admin_partner_checks(uuid) from public, anon;
grant execute on function public.admin_partner_checks(uuid) to authenticated, service_role;

-- ── 6. approving a document submission records its checks (298's body) ──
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

  -- 306: what this approval actually checked, as badges — one per kind of
  -- document the reviewer had in front of them.
  insert into public.partner_checks (user_id, kind, evidence, checked_by, note)
  select v_sub.user_id, m.kind, m.evidence, v_uid, 'recorded on approving the submission'
    from (select distinct on (x.kind) x.kind, x.evidence
            from public.verification_documents d
            join (values ('result', 'result', 'result_document'),
                         ('government_id', 'identity', 'government_id'),
                         ('admit_card', 'identity', 'admit_card'),
                         ('work_proof', 'work_experience', 'work_proof'),
                         ('certificate', 'certification', 'certificate'),
                         ('degree', 'qualification', 'degree')) as x(doc_kind, kind, evidence)
              on x.doc_kind = d.kind
           where d.submission_id = p_submission_id
           order by x.kind, x.evidence) m
   where not exists (select 1 from public.partner_checks c
                      where c.user_id = v_sub.user_id and c.kind = m.kind and c.revoked_at is null);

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

-- ── 7. the public profile: 128's body, checks and an unbadged partner ───
create or replace function public.get_public_mentor(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_min_ratings constant int := 5;
  v_profile     record;
  v_links       json;
  v_reliability json;
begin
  -- 306: no `verified_title is not null` here. Who may be shown is
  -- `is_verified_mentor` below, which follows the setting; the title is
  -- returned as it is (null when nothing was checked).
  select p.id, p.full_name, m.verified_title, m.domain, m.bio,
         m.sessions_completed, m.learners_taught,
         m.rating_avg, m.rating_count, m.abandonment_flags
    into v_profile
  from public.mentor_profiles m
  join public.profiles p on p.id = m.user_id
  where m.user_id = p_user_id;

  if not found then
    return null;
  end if;

  if not public.is_verified_mentor(p_user_id) then
    return null;
  end if;

  select coalesce(json_agg(json_build_object(
           'platform', l.platform,
           'url',      l.url,
           'hostname', l.hostname
         ) order by l.platform), '[]'::json)
    into v_links
  from public.mentor_profile_links l
  where l.user_id = p_user_id and l.status = 'approved';

  -- Computed here rather than in the caller, for the same reason the
  -- rating average is: a number that never leaves Postgres when the flag
  -- is off cannot be leaked by a caller that forgets to check.
  if public.flag_on_for_me('enableMentorReliabilityStat') then
    v_reliability := public.mentor_reliability(p_user_id);
  else
    v_reliability := null;
  end if;

  return json_build_object(
    'user_id',            v_profile.id,
    'full_name',          v_profile.full_name,
    'verified_title',     v_profile.verified_title,
    'domain',             v_profile.domain,
    'bio',                v_profile.bio,
    'sessions_completed', v_profile.sessions_completed,
    'learners_taught',    v_profile.learners_taught,
    'rating_count',       v_profile.rating_count,
    'rating_avg',         case when v_profile.rating_count >= v_min_ratings
                               then v_profile.rating_avg else null end,
    'rating_visible',     v_profile.rating_count >= v_min_ratings,
    'min_ratings',        v_min_ratings,
    -- Shown, never hidden, whatever the reliability flag says. This is the
    -- 012 guarantee and 128 does not weaken it.
    'abandonment_flags',  v_profile.abandonment_flags,
    'reliability',        v_reliability,
    'links',              v_links,
    -- 306: what a reviewer checked, as kinds. Never a document.
    'checks',             public.partner_check_kinds(p_user_id)
  );
end;
$$;

-- ── 8. DigiLocker as a profile link ─────────────────────────────────────
-- A tutor may share a DigiLocker link learners open themselves; like every
-- link it is reviewed before it shows (012/115), and it is labelled as
-- shared by the tutor unless a reviewer recorded a `digilocker_link` check.
alter table public.mentor_profile_links drop constraint if exists mentor_profile_links_platform_check;
alter table public.mentor_profile_links add constraint mentor_profile_links_platform_check
  check (platform in ('linkedin','youtube','github','x','kaggle','credly','researchgate','website','digilocker'));

-- ── proof ───────────────────────────────────────────────────────────────
do $proof$
declare
  v_def text;
begin
  if public.partner_onboarding_mode() <> 'documents' then
    raise exception '306 proof: the onboarding mode does not ship as documents';
  end if;
  if (public.partner_onboarding_state() ->> 'mode') <> 'documents' then
    raise exception '306 proof: the published state disagrees with the mode';
  end if;
  -- In documents mode no track admits teaching without proof (except general).
  if public.partner_teaching_needs_proof('general') then
    raise exception '306 proof: the general track asked for proof';
  end if;
  if exists (select 1 from public.verticals v where v.key <> 'general' and not public.partner_teaching_needs_proof(v.key)) then
    raise exception '306 proof: a track admitted teaching without proof in documents mode';
  end if;
  if exists (select 1 from public.verticals v where v.teaching_proof_required) then
    raise exception '306 proof: a track ships requiring proof';
  end if;
  -- Unknown person: refused cleanly, and the functions actually run.
  if public.pool_partner_refusal(gen_random_uuid(), 'bpsc') <> 'ROLE_NOT_HELD' then
    raise exception '306 proof: pool_partner_refusal does not refuse a stranger';
  end if;
  if public.is_verified_mentor(gen_random_uuid()) then
    raise exception '306 proof: a stranger counts as a partner';
  end if;
  if public.get_public_mentor(gen_random_uuid()) is not null then
    raise exception '306 proof: a stranger has a public profile';
  end if;
  if (public.partner_check_kinds(gen_random_uuid()))::text <> '[]' then
    raise exception '306 proof: a stranger has checks';
  end if;

  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
   where c.conrelid = 'public.verification_documents'::regclass and c.conname = 'verification_documents_kind_check';
  if v_def is null or v_def not like '%admit_card%' then
    raise exception '306 proof: the new evidence kinds are not accepted';
  end if;
  select pg_get_constraintdef(c.oid) into v_def from pg_constraint c
   where c.conrelid = 'public.mentor_profile_links'::regclass and c.conname = 'mentor_profile_links_platform_check';
  if v_def is null or v_def not like '%digilocker%' then
    raise exception '306 proof: DigiLocker links are not accepted';
  end if;

  if has_table_privilege('anon', 'public.partner_checks', 'select')
     or has_table_privilege('anon', 'public.partner_onboarding_settings', 'select')
     or has_table_privilege('authenticated', 'public.partner_onboarding_settings', 'select') then
    raise exception '306 proof: a client role reads a private 306 table';
  end if;

  raise notice '306 proof: ships in documents mode; every track still needs proof; badges and DigiLocker links accepted; private tables private';
end
$proof$;
