-- ═══════════════════════════════════════════════════════════════════════
-- 274 · AN APPLICANT CAN APPLY, THE OPEN TRACK IS OPEN, AND A PENDING
--       APPLICANT IS TOLD THEIR VERIFICATION IS PENDING
-- ═══════════════════════════════════════════════════════════════════════
--
-- Three defects, each found by driving the app's own door on real Postgres
-- (src/lib/db/pglite/applyAndPublish274.test.ts, and the @db scenarios in
-- verification.feature and credentials-and-topics.feature).
--
-- 1. NOBODY NEW COULD APPLY. `submitVerification` (src/lib/verification/
--    service.ts) writes the submission, calls `request_mentor_role` (which
--    leaves a PENDING mentor role and an empty `mentor_profiles` row,
--    125:296-331), then `upsertMentorProfile` (identity.ts:382) — a
--    PostgREST upsert, INSERT … ON CONFLICT DO UPDATE, as `authenticated`.
--    Postgres checks the INSERT policy's WITH CHECK before it looks for a
--    conflict, and 210's `mentor_self_insert` demanded an ACTIVE mentor role.
--    A first-time applicant's role is pending, so `POST /api/verify` failed
--    with 42501 after the submission had been written. Same for
--    `POST /api/register/mentor`.
--
--    THE FIX widens the insert policy to an active OR PENDING mentor role —
--    somebody who has applied. A learner who never applied still cannot make
--    a partner record (210's reason stands).
--
--    ⚠️  AND A CLIENT NEVER WRITES `verified_title`. Widening the door must
--        not let an applicant make a profile that looks verified. It already
--        could, by a different door: `mentor_self_update` (006) lets the row's
--        owner update any column, and `enforce_verified_title` (005) only
--        refuses a change once the title is SET — null to "BPSC Topper" was
--        allowed. `trg_a_verified_title_is_the_reviews` refuses any client
--        write (256's `is_direct_client_write`) that sets or changes it, on
--        insert and update. `admin_review_verification` is a definer and runs
--        as its owner, so the review — the only writer — is untouched.
--
-- 2. THE OPEN TRACK WAS UNREACHABLE FROM THE PUBLISH FORM. The insert policy
--    `sessions_verified_mentor_insert` (014:291) demanded
--    `is_verified_mentor` — a verified title — so a partner with an active
--    role and no credential was refused (42501) publishing in `general`,
--    the track `assert_can_publish_in` (129:274-282) opens to any active
--    partner. 260's trigger already asks `assert_can_publish_in` on this
--    door, and runs first; the policy now agrees with it: a verified
--    partner as before, OR an active partner in `general`.
--
-- 3. A PENDING APPLICANT WAS TOLD THEY HOLD NO ROLE. `mentor_accept_campaign`
--    (265:490) checked `has_role('mentor')` before the verified title, and an
--    applicant's mentor role IS pending, so the refusal was ROLE_NOT_HELD,
--    never VERIFICATION_PENDING. The pool was still protected. 265's body,
--    verbatim, with the two checks swapped: the title first, then the role
--    (a verified partner who was suspended still hears ROLE_NOT_HELD).
--    `pool_partner_refusal` (265:223) is deliberately left as it is.
-- ═══════════════════════════════════════════════════════════════════════


-- ── 1. Applying ─────────────────────────────────────────────────────────

drop policy if exists mentor_self_insert on public.mentor_profiles;

create policy mentor_self_insert on public.mentor_profiles
  for insert
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.role_memberships rm
       where rm.user_id = auth.uid()
         and rm.role = 'mentor'
         and rm.status in ('active', 'pending')
    )
  );

comment on policy mentor_self_insert on public.mentor_profiles is
  '210, widened by 274 to a PENDING mentor role: an applicant''s upsert (INSERT ... ON CONFLICT DO UPDATE) is checked against this even when the row exists. verified_title is guarded by trg_a_verified_title_is_the_reviews.';

-- ⚠️  NOT SECURITY DEFINER: it reads `current_user` (256's rule).
create or replace function public.refuse_client_verified_title()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.is_direct_client_write() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.verified_title is not null then
      raise exception 'FORBIDDEN: a verified title is written by the verification review, not by its holder';
    end if;
  elsif new.verified_title is distinct from old.verified_title then
    raise exception 'FORBIDDEN: a verified title is written by the verification review, not by its holder';
  end if;

  return new;
end;
$$;

comment on function public.refuse_client_verified_title() is
  '274: a client (authenticated/anon) never sets or changes mentor_profiles.verified_title; the review (a definer) is its only writer. Not SECURITY DEFINER: it reads current_user.';

drop trigger if exists trg_a_verified_title_is_the_reviews on public.mentor_profiles;
create trigger trg_a_verified_title_is_the_reviews
  before insert or update on public.mentor_profiles
  for each row execute function public.refuse_client_verified_title();


-- ── 2. The open track ───────────────────────────────────────────────────

drop policy if exists sessions_verified_mentor_insert on public.sessions;

create policy sessions_verified_mentor_insert on public.sessions
  for insert with check (
    mentor_id = auth.uid()
    and (
      public.is_verified_mentor(auth.uid())
      or (vertical_key = 'general' and public.has_role('mentor'))
    )
  );

comment on policy sessions_verified_mentor_insert on public.sessions is
  '014, widened by 274: a verified partner, or an active partner in the open general track (129). The track itself is checked by 260''s trigger.';


-- ── 3. Accepting a pool ─────────────────────────────────────────────────
-- 265's body, verbatim, with the verified-title check moved above the role.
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
  if v_title is null then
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

comment on function public.mentor_accept_campaign is
  'A verified partner claims the pot. 222: in the pool''s own track. 265: not past the deadline, not a pool the partner is in, and not while the creator chooses (enablePoolPartnerChoice). 274: the verified title is asked before the role, so a pending applicant hears VERIFICATION_PENDING.';


-- ── Proof ───────────────────────────────────────────────────────────────
-- Every door above, CALLED as a real `authenticated` caller against fixtures
-- built here, inside a block that ALWAYS rolls back (it ends by raising a
-- sentinel). The temporary grants are rolled back with it — on the fresh
-- chain `authenticated` holds no table grants; on Supabase it already does.
do $$
declare
  v_stage    text := 'arrange';
  v_app      uuid := gen_random_uuid();   -- pending applicant, row from request_mentor_role
  v_open     uuid := gen_random_uuid();   -- active partner, no title, no credential
  v_lrn      uuid := gen_random_uuid();   -- learner only
  v_starter  uuid := gen_random_uuid();
  v_pool     uuid;
  v_track    text;
  v_res      text;
  v_skip     boolean := false;
begin
  begin
    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    if v_track is null then
      raise exception 'proof-274-skip: no enabled credentialed track';
    end if;

    insert into auth.users (id) values (v_app), (v_open), (v_lrn), (v_starter);
    insert into public.profiles (id, full_name) values
      (v_app, '274 probe - applicant'), (v_open, '274 probe - open partner'),
      (v_lrn, '274 probe - learner'), (v_starter, '274 probe - starter')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values
      (v_app, 'mentor', 'pending'), (v_open, 'mentor', 'active')
      on conflict (user_id, role) do update set status = excluded.status;
    insert into public.mentor_profiles (user_id) values (v_app), (v_open)
      on conflict (user_id) do nothing;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_starter, '274 probe pool', v_track, 9900, 29700, 3,
            'open_to_mentors', now() + interval '7 days')
    returning id into v_pool;

    begin
      grant select, insert, update on public.mentor_profiles to authenticated;
      grant select, insert on public.sessions to authenticated;
      grant select on public.role_memberships to authenticated;
    exception when insufficient_privilege then
      null;
    end;

    v_stage := 'act';

    -- 3. The pending applicant is told why, as the definer sees it.
    perform set_config('request.jwt.claim.sub', v_app::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_app, 'role', 'authenticated')::text, true);
    begin
      perform public.mentor_accept_campaign(v_pool, 'an outline for the class');
      v_res := 'ACCEPTED';
    exception when others then
      v_res := sqlerrm;
    end;
    if v_res <> 'VERIFICATION_PENDING' then
      raise exception '274: a pending applicant accepting a pool heard % instead of VERIFICATION_PENDING', v_res;
    end if;

    begin
      set local role authenticated;
    exception when insufficient_privilege then
      v_skip := true;
    end;

    if not v_skip then
      -- 1. The applicant's upsert, exactly as PostgREST sends it.
      insert into public.mentor_profiles (user_id, domain, service_status)
      values (v_app, v_track, 'selected_not_joined')
      on conflict (user_id) do update set domain = excluded.domain, service_status = excluded.service_status;

      -- ...but never a title.
      begin
        update public.mentor_profiles set verified_title = '274 probe topper' where user_id = v_app;
        v_res := 'ACCEPTED';
      exception when others then
        v_res := sqlerrm;
      end;
      if v_res not like 'FORBIDDEN: a verified title%' then
        raise exception '274: an applicant wrote their own verified title (%)', v_res;
      end if;

      -- A learner who never applied still cannot make a partner record.
      perform set_config('request.jwt.claim.sub', v_lrn::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_lrn, 'role', 'authenticated')::text, true);
      begin
        insert into public.mentor_profiles (user_id, domain) values (v_lrn, v_track)
        on conflict (user_id) do update set domain = excluded.domain;
        v_res := 'ACCEPTED';
      exception when others then
        v_res := sqlstate;
      end;
      if v_res <> '42501' then
        raise exception '274: a learner who never applied made a partner record (%)', v_res;
      end if;

      -- 2. The open track, through the publish form's door.
      perform set_config('request.jwt.claim.sub', v_open::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', v_open, 'role', 'authenticated')::text, true);
      insert into public.sessions (mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity)
      values (v_open, '274 probe general', 'general', 0, now() + interval '3 days', 1, 10);
      begin
        insert into public.sessions (mentor_id, title, vertical_key, price_paise, scheduled_at, floor_learners, capacity)
        values (v_open, '274 probe track', v_track, 0, now() + interval '4 days', 1, 10);
        v_res := 'ACCEPTED';
      exception when others then
        v_res := sqlerrm;
      end;
      if v_res not like 'NOT_VERIFIED_IN_DOMAIN%' then
        raise exception '274: a partner with no credential published in % (%)', v_track, v_res;
      end if;

      reset role;
    end if;

    raise exception 'proof-274-rollback';
  exception when others then
    if sqlerrm = 'proof-274-rollback' then
      if v_skip then
        raise notice '274: the definer refusal ran; SKIPPED the client-role writes (cannot SET ROLE authenticated here) - pglite/applyAndPublish274.test.ts covers them';
      else
        raise notice '274: applying, the title guard, the open track and the pending refusal all ran and were rolled back';
      end if;
    elsif sqlerrm like 'proof-274-skip%' then
      raise notice '274: probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '274: probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '274:%' then
      raise;
    else
      raise exception '274: a door is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

do $$
begin
  if exists (select 1 from public.campaigns where title = '274 probe pool')
     or exists (select 1 from public.sessions where title like '274 probe%')
     or exists (select 1 from public.profiles where full_name like '274 probe%') then
    raise exception '274: the probe did not roll back';
  end if;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace
              and proname = 'refuse_client_verified_title' and prosecdef) then
    raise exception '274: refuse_client_verified_title is SECURITY DEFINER, so it would see its owner and refuse nothing';
  end if;
end $$;
