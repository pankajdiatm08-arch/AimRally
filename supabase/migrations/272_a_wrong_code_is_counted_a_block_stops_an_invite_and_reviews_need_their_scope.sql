-- ═══════════════════════════════════════════════════════════════════════
--  272 — A WRONG CODE IS COUNTED, A BLOCK STOPS AN INVITE, AND A REVIEW
--        NEEDS ITS OWN SCOPE
-- ═══════════════════════════════════════════════════════════════════════
--
--  Three security defects, each confirmed by a run on real Postgres (the
--  access spec, 12 Oct 2026) rather than by reading.
--
--  ── 1. THE OTP ATTEMPT CAP NEVER TRIPPED ────────────────────────────────
--
--     `verify_phone_otp` (013:159-163), `complete_phone_recovery`
--     (025:214-218) and `complete_phone_signin` (041:118-121) all did
--
--         update … set attempts = attempts + 1 where id = …;
--         raise exception 'OTP_INCORRECT';
--
--     and the RAISE ROLLS BACK THE UPDATE. Every request is one transaction
--     (PostgREST, and the PGlite bridge's `withSession`), so the counter
--     never moved: five wrong codes answered OTP_INCORRECT and so did the
--     sixth, and the five-guess cap was decoration. Guessing a six-digit code
--     was bounded only by the expiry window and the route rate limits.
--     025:205-211 had the same shape twice more — `status := 'expired'` then
--     a raise — so a recovery was never actually marked expired.
--
--     FIX: A REFUSAL THAT WRITES RETURNS; A REFUSAL THAT WRITES NOTHING STILL
--     RAISES. The three writing refusals now return a verdict,
--
--         {"ok": false, "code": "OTP_INCORRECT", "message": "OTP_INCORRECT",
--          "attempts_left": 3}
--
--     which commits with the request. `message` is word for word what the
--     old raise said, so the repositories (`assertVerdict` in
--     repositories/support.ts) turn it into the same DataError, the same
--     HTTP status and the same copy as before. Everything that writes
--     nothing — UNAUTHENTICATED, OTP_NOT_FOUND, PHONE_ALREADY_USED, and the
--     no-write OTP_EXPIRED / OTP_TOO_MANY_ATTEMPTS of 013 and 041 — raises
--     exactly as it did. Success gains `"ok": true` and is otherwise
--     unchanged. Signatures and return types are unchanged, so `create or
--     replace` keeps 206's grants (sign-in and recovery: service_role only).
--
--     Checked and fine: `request_phone_otp`, `request_phone_signin` and
--     `begin_phone_recovery` raise only before they write (or never raise);
--     assessment "attempts" (078/120) are rows inserted per attempt, not a
--     guess counter. There is no other OTP / code-hash function.
--
--  ── 2. A BLOCK DID NOT STOP A POOL INVITE ───────────────────────────────
--
--     The only rule on `campaign_invites` inserts is 010's
--     `campaign_invites_inviter_write` (inviter_id = auth.uid()); no trigger,
--     RPC or `createInvite` consulted `is_blocked_between`. So a partner a
--     learner had blocked could still put a named pool invite — and its
--     `invite_received` notification — in front of them.
--
--     FIX: a BEFORE INSERT OR UPDATE OF invitee_id trigger. Either block
--     direction refuses, and it refuses as an ORDINARY NOT_FOUND ("no such
--     person" when inviting, "no such invite" when redeeming) — the same
--     no-oracle rule 240 keeps for calls: neither person learns from the
--     refusal that a block exists. The update arm covers
--     `accept_campaign_invite`, which writes `invitee_id = coalesce(invitee_id,
--     auth.uid())`, so a link invite cannot be redeemed across a block
--     either (the raise rolls back the membership insert with it).
--     `createInvite` checks the same thing first (the mock has no triggers).
--
--  ── 3. THREE REVIEW DOORS CHECKED "ADMIN", NOT THE SCOPE 023 GIVES THEM ─
--
--     023 split staff into verification / finance / safety / platform and
--     moved the finance and platform RPCs to `require_scope`. Three review
--     RPCs were never moved and still asked only `is_admin()`:
--
--         resolve_safety_report       (017)  → safety
--         admin_review_verification   (011)  → verification
--         admin_review_profile_link   (012)  → verification
--
--     So, at the database, a verification-only admin could uphold safety
--     reports and thereby suspend partners, and a safety-only admin could
--     approve mentor verifications (which ADDS a role). Each is redefined
--     below from its latest full definition (no later migration redefines or
--     patches any of the three — checked by grep, and
--     `verify:anchored-edits` covers in-place patches) with exactly one line
--     added: `perform public.require_scope('<scope>')`. The `is_admin()` line
--     is kept so a non-admin is still told FORBIDDEN, word for word.
--
--  Every block below is followed by an in-chain proof that RAISES if the
--  defect were back. Each proof runs in a sub-block that ends by raising a
--  sentinel, so its fixtures leave no trace.
-- ═══════════════════════════════════════════════════════════════════════

-- ═══════════════════════════════════════════════════════════════════════
--  1a. verify_phone_otp (013) — a signed-in person verifying their number
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.verify_phone_otp(
  p_phone     text,
  p_code_hash text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.phone_verifications%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- Most recent unconsumed challenge for this person and number.
  select * into v_row
  from public.phone_verifications
  where user_id = v_uid and phone = p_phone and consumed_at is null
  order by created_at desc
  limit 1
  for update;

  if not found then
    raise exception 'OTP_NOT_FOUND';
  end if;

  if v_row.expires_at <= now() then
    raise exception 'OTP_EXPIRED';
  end if;

  if v_row.attempts >= 5 then
    raise exception 'OTP_TOO_MANY_ATTEMPTS';
  end if;

  if v_row.code_hash <> p_code_hash then
    update public.phone_verifications
       set attempts = attempts + 1
     where id = v_row.id;
    -- 272: RETURNED, not raised. A raise here rolled the increment back, so
    -- the cap above could never trip.
    return json_build_object(
      'ok', false, 'code', 'OTP_INCORRECT', 'message', 'OTP_INCORRECT',
      'attempts_left', greatest(0, 5 - (v_row.attempts + 1)));
  end if;

  -- Re-check at redemption: someone else may have verified the same number
  -- in the window between issue and redeem.
  if exists (
    select 1 from public.profiles
    where phone = p_phone and phone_verified = true and id <> v_uid
  ) then
    raise exception 'PHONE_ALREADY_USED';
  end if;

  update public.phone_verifications
     set consumed_at = now(), attempts = attempts + 1
   where id = v_row.id;

  update public.profiles
     set phone = p_phone, phone_verified = true
   where id = v_uid;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, null, 'phone.verified', 'profile', v_uid::text,
     json_build_object('phone_last4', right(p_phone, 4))::jsonb);

  return json_build_object('ok', true, 'phone_verified', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  1b. complete_phone_recovery (025) — no session, service_role only (206)
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.complete_phone_recovery(
  p_phone     text,
  p_code_hash text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_user uuid;
  v_req  public.account_recovery_requests%rowtype;
begin
  select id into v_user from public.profiles
  where phone = p_phone and phone_verified = true;
  if v_user is null then
    raise exception 'OTP_NOT_FOUND: start a recovery first';
  end if;

  select * into v_req from public.account_recovery_requests
  where user_id = v_user and channel = 'phone' and status = 'pending'
  order by created_at desc limit 1
  for update;

  if not found then
    raise exception 'OTP_NOT_FOUND: start a recovery first';
  end if;

  -- 272: each of the three refusals below WRITES, so each RETURNS. Raised,
  -- the write was rolled back: the attempt never counted and the request
  -- was never marked expired.
  if v_req.expires_at < now() then
    update public.account_recovery_requests set status = 'expired' where id = v_req.id;
    return json_build_object(
      'ok', false, 'code', 'OTP_EXPIRED',
      'message', 'OTP_EXPIRED: that recovery has expired, start again');
  end if;
  if v_req.attempts >= 5 then
    update public.account_recovery_requests set status = 'expired' where id = v_req.id;
    return json_build_object(
      'ok', false, 'code', 'OTP_TOO_MANY_ATTEMPTS',
      'message', 'OTP_TOO_MANY_ATTEMPTS: too many incorrect codes, start again',
      'attempts_left', 0);
  end if;

  if v_req.code_hash is distinct from p_code_hash then
    update public.account_recovery_requests
       set attempts = attempts + 1
     where id = v_req.id;
    return json_build_object(
      'ok', false, 'code', 'OTP_INCORRECT',
      'message', 'OTP_INCORRECT: that code is not correct',
      'attempts_left', greatest(0, 5 - (v_req.attempts + 1)));
  end if;

  update public.account_recovery_requests
     set status = 'completed', verified_at = now(), completed_at = now()
   where id = v_req.id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_user, null, 'recovery.phone_completed', 'profile', v_user::text,
     json_build_object('request_id', v_req.id)::jsonb);

  return json_build_object('ok', true, 'user_id', v_user, 'request_id', v_req.id,
                           'status', 'completed');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  1c. complete_phone_signin (041) — no session, service_role only (206)
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.complete_phone_signin(
  p_phone text, p_code_hash text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_row     public.phone_signin_challenges%rowtype;
  v_user_id uuid;
begin
  select * into v_row
    from public.phone_signin_challenges
   where phone = p_phone and consumed_at is null
   order by created_at desc
   limit 1
   for update;

  if not found then raise exception 'OTP_NOT_FOUND'; end if;
  if v_row.expires_at <= now() then raise exception 'OTP_EXPIRED'; end if;
  if v_row.attempts >= 5 then raise exception 'OTP_TOO_MANY_ATTEMPTS'; end if;

  if v_row.code_hash <> p_code_hash then
    update public.phone_signin_challenges set attempts = attempts + 1 where id = v_row.id;
    -- 272: returned, not raised, so the increment commits.
    return json_build_object(
      'ok', false, 'code', 'OTP_INCORRECT', 'message', 'OTP_INCORRECT',
      'attempts_left', greatest(0, 5 - (v_row.attempts + 1)));
  end if;

  update public.phone_signin_challenges set consumed_at = now() where id = v_row.id;

  -- ⚠️  VERIFIED ONLY. An unverified `phone` value on someone else's row
  --     must never be treated as proof that THIS caller is that person.
  select id into v_user_id
    from public.profiles
   where phone = p_phone and phone_verified = true
   limit 1;

  return json_build_object(
    'ok', true,
    'matched', v_user_id is not null,
    'existing_user_id', v_user_id
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · SIX WRONG CODES TRIP THE CAP, IN ALL THREE DOORS.
--
--  Every call runs in its own `begin … exception` sub-block: that is a
--  subtransaction, so a raise inside it rolls back exactly what a raise in a
--  real request rolls back. If any of the three ever raised after writing
--  again, the counter would stay at 0 and the sixth call would not answer
--  OTP_TOO_MANY_ATTEMPTS.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_user  uuid := gen_random_uuid();
  v_phone text := '+9190000' || lpad((floor(random() * 100000))::int::text, 5, '0');
  v_good  text := repeat('a', 64);
  v_bad   text := repeat('b', 64);
  v_code  text;
  v_door  text;
  v_stage text := 'arrange';
  i       int;
begin
  begin
    insert into auth.users (id) values (v_user);
    insert into public.profiles (id, full_name) values (v_user, '272 probe')
      on conflict (id) do update set full_name = excluded.full_name;
    -- free the number from anyone else (unique on profiles.phone, 002)
    update public.profiles set phone = null, phone_verified = false where phone = v_phone and id <> v_user;

    v_stage := 'act';
    foreach v_door in array array['verify_phone_otp', 'complete_phone_signin', 'complete_phone_recovery'] loop
      if v_door = 'verify_phone_otp' then
        perform set_config('request.jwt.claim.sub', v_user::text, true);
        perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
        update public.profiles set phone = null, phone_verified = false where id = v_user;
        insert into public.phone_verifications (user_id, phone, code_hash, expires_at)
          values (v_user, v_phone, v_good, now() + interval '10 minutes');
      elsif v_door = 'complete_phone_signin' then
        perform set_config('request.jwt.claim.sub', '', true);
        perform set_config('request.jwt.claims', '', true);
        insert into public.phone_signin_challenges (phone, code_hash, expires_at)
          values (v_phone, v_good, now() + interval '10 minutes');
      else
        perform set_config('request.jwt.claim.sub', '', true);
        perform set_config('request.jwt.claims', '', true);
        update public.profiles set phone = v_phone, phone_verified = true where id = v_user;
        update public.account_recovery_requests set status = 'expired'
         where user_id = v_user and status in ('pending', 'verified');
        insert into public.account_recovery_requests (user_id, channel, code_hash, expires_at)
          values (v_user, 'phone', v_good, now() + interval '30 minutes');
      end if;

      for i in 1..6 loop
        begin
          execute format('select public.%I($1, $2)->>''code''', v_door) into v_code using v_phone, v_bad;
        exception when others then
          v_code := split_part(sqlerrm, ':', 1);
        end;
        if i <= 5 and v_code is distinct from 'OTP_INCORRECT' then
          raise exception '272: %: wrong code #% answered %, not OTP_INCORRECT', v_door, i, v_code;
        end if;
        if i = 6 and v_code is distinct from 'OTP_TOO_MANY_ATTEMPTS' then
          raise exception '272: %: the sixth wrong code answered % - the attempt cap does not trip', v_door, v_code;
        end if;
      end loop;

      -- and the RIGHT code no longer works on that challenge
      begin
        execute format('select coalesce(public.%I($1, $2)->>''code'', ''SUCCEEDED'')', v_door) into v_code using v_phone, v_good;
      exception when others then
        v_code := split_part(sqlerrm, ':', 1);
      end;
      if v_code not in ('OTP_TOO_MANY_ATTEMPTS', 'OTP_NOT_FOUND') then
        raise exception '272: %: the correct code answered % after the cap tripped', v_door, v_code;
      end if;
    end loop;

    -- recovery's cap also EXPIRES the request, durably
    if (select status from public.account_recovery_requests
         where user_id = v_user order by created_at desc limit 1) is distinct from 'expired' then
      raise exception '272: a recovery that hit the cap is not marked expired';
    end if;

    raise exception 'otp-272-probe-rollback';
  exception when others then
    if sqlerrm like 'otp-272-probe-rollback%' then
      raise notice '272: six wrong codes trip the cap in verify_phone_otp, complete_phone_signin and complete_phone_recovery - rolled back';
    elsif v_stage = 'arrange' then
      raise notice '272: OTP probe SKIPPED - could not arrange a person (%)', sqlerrm;
    elsif sqlerrm like '272:%' then
      raise;
    else
      raise exception '272: the OTP probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  2. A block, in either direction, stops a named pool invite and its
--     redemption. Refused as an ordinary NOT_FOUND (see the header).
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.enforce_block_on_campaign_invite()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if new.invitee_id is not null and public.is_blocked_between(new.inviter_id, new.invitee_id) then
    if tg_op = 'INSERT' then
      raise exception 'NOT_FOUND: no such person';
    end if;
    raise exception 'NOT_FOUND: no such invite';
  end if;
  -- Redeeming: the person redeeming is the one who joins, whatever the
  -- invite was addressed to.
  if tg_op = 'UPDATE' and v_uid is not null and v_uid <> new.inviter_id
     and public.is_blocked_between(new.inviter_id, v_uid) then
    raise exception 'NOT_FOUND: no such invite';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_block_on_campaign_invite on public.campaign_invites;
create trigger trg_block_on_campaign_invite
  before insert or update of invitee_id on public.campaign_invites
  for each row execute function public.enforce_block_on_campaign_invite();

-- Trigger bodies cannot be called directly; revoked as hygiene (206's rule).
revoke all on function public.enforce_block_on_campaign_invite() from public;
revoke all on function public.enforce_block_on_campaign_invite() from anon;

-- ── PROOF 2 · blocked either way: refused; unblocked: written ──────────
do $$
declare
  v_learner uuid := gen_random_uuid();
  v_partner uuid := gen_random_uuid();
  v_other   uuid := gen_random_uuid();
  v_pool    uuid;
  v_track   text;
  v_stage   text := 'arrange';
  v_err     text;
begin
  begin
    select key into v_track from public.verticals where enabled order by key limit 1;
    if v_track is null then raise exception 'no enabled track'; end if;
    insert into auth.users (id) values (v_learner), (v_partner), (v_other);
    insert into public.profiles (id, full_name) values
      (v_learner, '272 learner'), (v_partner, '272 partner'), (v_other, '272 other')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.campaigns (originator_id, title, vertical_key, per_learner_paise, viability_paise,
                                  floor_learners, status, expires_at)
      values (v_other, '272 probe pool', v_track, 10000, 30000, 3, 'gathering_learners', now() + interval '14 days')
      returning id into v_pool;

    v_stage := 'act';
    -- the learner blocks the partner; the partner tries to invite the learner
    insert into public.user_blocks (blocker_id, blocked_id, reason) values (v_learner, v_partner, '272 probe');
    begin
      insert into public.campaign_invites (campaign_id, token, inviter_id, invitee_id, status, depth, expires_at)
        values (v_pool, 'probe272-a-' || gen_random_uuid(), v_partner, v_learner, 'sent', 1, now() + interval '14 days');
      raise exception '272: a partner the learner blocked put a pool invite in front of them';
    exception when others then
      if sqlerrm like '272:%' then raise; end if;
      if sqlerrm not like 'NOT_FOUND%' then
        raise exception '272: the blocked invite was refused, but not as an ordinary NOT_FOUND: %', sqlerrm;
      end if;
    end;
    -- the other direction: the blocker inviting the person they blocked
    begin
      insert into public.campaign_invites (campaign_id, token, inviter_id, invitee_id, status, depth, expires_at)
        values (v_pool, 'probe272-b-' || gen_random_uuid(), v_learner, v_partner, 'sent', 1, now() + interval '14 days');
      raise exception '272: a learner invited the partner they blocked';
    exception when others then
      if sqlerrm like '272:%' then raise; end if;
      if sqlerrm not like 'NOT_FOUND%' then raise exception '272: refused, but not as NOT_FOUND: %', sqlerrm; end if;
    end;
    -- a link invite from the partner cannot be redeemed by the learner
    insert into public.campaign_invites (campaign_id, token, inviter_id, invitee_id, status, depth, expires_at)
      values (v_pool, 'probe272-c', v_partner, null, 'sent', 1, now() + interval '14 days');
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_learner, 'role', 'authenticated')::text, true);
    begin
      perform public.accept_campaign_invite('probe272-c');
      raise exception '272: a learner redeemed a pool link from the partner they blocked';
    exception when others then
      if sqlerrm like '272:%' then raise; end if;
      if sqlerrm not like 'NOT_FOUND%' then raise exception '272: redemption refused, but not as NOT_FOUND: %', sqlerrm; end if;
    end;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    -- no block: the same invite is written
    insert into public.campaign_invites (campaign_id, token, inviter_id, invitee_id, status, depth, expires_at)
      values (v_pool, 'probe272-d-' || gen_random_uuid(), v_partner, v_other, 'sent', 1, now() + interval '14 days');

    raise exception 'invite-272-probe-rollback';
  exception when others then
    if sqlerrm like 'invite-272-probe-rollback%' then
      raise notice '272: a block in either direction refuses a pool invite and its redemption as NOT_FOUND; no block, no refusal - rolled back';
    elsif v_stage = 'arrange' then
      raise notice '272: invite probe SKIPPED - could not arrange a pool (%)', sqlerrm;
    elsif sqlerrm like '272:%' then
      raise;
    else
      raise exception '272: the invite probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  3a. resolve_safety_report (017) → the SAFETY scope
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.resolve_safety_report(
  p_report_id  uuid,
  p_outcome    text,
  p_resolution text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_report    public.safety_reports%rowtype;
  v_upheld    int;
  v_suspended boolean := false;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  -- 272: upholding a report can suspend a partner. That is the safety
  -- scope's decision (023), not any admin's.
  perform public.require_scope('safety');
  if p_outcome not in ('upheld','dismissed') then
    raise exception 'VALIDATION_FAILED: outcome must be upheld or dismissed';
  end if;
  if p_resolution is null or length(trim(p_resolution)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  select * into v_report from public.safety_reports where id = p_report_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such report';
  end if;
  if v_report.status <> 'open' then
    raise exception 'ALREADY_REVIEWED';
  end if;

  update public.safety_reports
     set status = p_outcome, resolved_by = v_uid,
         resolution = p_resolution, resolved_at = now()
   where id = p_report_id;

  if p_outcome = 'upheld' then
    select count(*) into v_upheld
    from public.safety_reports
    where reported_id = v_report.reported_id
      and status = 'upheld'
      and created_at > now() - interval '90 days';

    if v_upheld >= 3 then
      update public.role_memberships
         set status = 'suspended',
             status_reason = 'three upheld safety reports within 90 days'
       where user_id = v_report.reported_id and role = 'mentor';
      v_suspended := true;
    end if;
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'safety.' || p_outcome, 'safety_report',
     p_report_id::text, p_resolution,
     json_build_object('reported_id', v_report.reported_id,
                       'upheld_in_90d', coalesce(v_upheld, 0),
                       'suspended', v_suspended)::jsonb);

  return json_build_object('report_id', p_report_id, 'status', p_outcome,
                           'mentor_suspended', v_suspended);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  3b. admin_review_verification (011) → the VERIFICATION scope
-- ═══════════════════════════════════════════════════════════════════════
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
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  -- 272: approving ADDS the mentor role. The verification scope's decision.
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

  -- Separation of duties: nobody signs off their own credentials.
  if not public.can_review_verification(v_sub.user_id) then
    raise exception 'SELF_REVIEW';
  end if;

  -- ── Reject ────────────────────────────────────────────────────────
  if p_decision = 'reject' then
    if p_note is null or length(trim(p_note)) = 0 then
      raise exception 'REASON_REQUIRED';
    end if;

    update public.verification_submissions
       set status = 'rejected', reviewer_id = v_uid,
           reviewer_note = p_note, reviewed_at = now()
     where id = p_submission_id;

    -- The pending membership goes back to revoked; the LEARNER membership
    -- is untouched, which is the whole point of Feature 2 scenario 5.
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

  -- ── Approve ───────────────────────────────────────────────────────
  -- Serving government staff: conduct rules may require prior sanction, so
  -- an explicit human acknowledgement is a precondition, not a checkbox
  -- rendered somewhere hopeful.
  if v_sub.service_status = 'serving' and not coalesce(p_conduct_ack, false) then
    raise exception 'ACKNOWLEDGEMENT_REQUIRED';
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

  -- ADD the mentor role. `on conflict do update` touches only this row:
  -- the learner membership, learner_profiles and learner_interests are
  -- never read here, let alone written.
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

  -- verified_title is written exactly once. Migration 005's trigger makes
  -- it immutable from here on, and pins display_title to match it.
  insert into public.mentor_profiles (user_id, verified_title, display_title, domain)
  values (v_sub.user_id, v_sub.claimed_title, v_sub.claimed_title, v_sub.vertical_key)
  on conflict (user_id) do update
    set verified_title = coalesce(mentor_profiles.verified_title, excluded.verified_title),
        display_title  = coalesce(mentor_profiles.verified_title, excluded.display_title),
        domain         = coalesce(mentor_profiles.domain, excluded.domain);

  -- Read back what the title ACTUALLY is. Someone verified once already
  -- keeps their first approved wording, so returning the newly claimed one
  -- here would put a title they do not hold into their notification.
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

-- ═══════════════════════════════════════════════════════════════════════
--  3c. admin_review_profile_link (012) → the VERIFICATION scope
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_review_profile_link(
  p_link_id  uuid,
  p_decision text,
  p_note     text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_link public.mentor_profile_links%rowtype;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  -- 272: profile links are reviewed under verification (023's table).
  perform public.require_scope('verification');

  if p_decision not in ('approve','reject') then
    raise exception 'VALIDATION_FAILED: decision must be approve or reject';
  end if;

  select * into v_link
  from public.mentor_profile_links where id = p_link_id for update;

  if not found then
    raise exception 'NOT_FOUND: no such profile link';
  end if;

  if p_decision = 'reject' and (p_note is null or length(trim(p_note)) = 0) then
    raise exception 'REASON_REQUIRED';
  end if;

  update public.mentor_profile_links
     set status = case when p_decision = 'approve' then 'approved' else 'rejected' end,
         reviewer_id = v_uid,
         reviewer_note = p_note,
         reviewed_at = now()
   where id = p_link_id;

  -- The URL and the reason are both recorded: reviewing a link is a
  -- judgement about a specific destination, and the destination can change.
  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin',
     case when p_decision = 'approve' then 'profile_link.approved'
          else 'profile_link.rejected' end,
     'mentor_profile_link', p_link_id::text, p_note,
     json_build_object(
       'mentor_id', v_link.user_id,
       'platform',  v_link.platform,
       'url',       v_link.url,
       'hostname',  v_link.hostname
     )::jsonb);

  return json_build_object(
    'id', p_link_id,
    'status', case when p_decision = 'approve' then 'approved' else 'rejected' end
  );
end;
$$;

-- ── PROOF 3 · the wrong scope is refused at all three doors ─────────────
--  A verification-only admin at the safety door, a safety-only admin at the
--  two verification doors. The ids name nothing: the scope check is reached
--  before the lookup, so a missing check would answer NOT_FOUND, not
--  SCOPE_REQUIRED. Then the right scope gets past the check (to NOT_FOUND).
do $$
declare
  v_granter uuid := gen_random_uuid();
  v_verif   uuid := gen_random_uuid();
  v_safety  uuid := gen_random_uuid();
  v_stage   text := 'arrange';
  v_err     text;
  r         record;
begin
  begin
    insert into auth.users (id) values (v_granter), (v_verif), (v_safety);
    insert into public.admin_email_domains (domain, note)
      values ('scopes272-probe.invalid', '272 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_granter, '272 granter', 'granter@scopes272-probe.invalid', true),
      (v_verif,   '272 verification admin', 'verif@scopes272-probe.invalid', true),
      (v_safety,  '272 safety admin', 'safety@scopes272-probe.invalid', true)
      on conflict (id) do update set full_name = excluded.full_name, email = excluded.email, is_internal = true;
    insert into public.role_memberships (user_id, role, status, granted_by) values
      (v_verif, 'admin', 'active', v_granter), (v_safety, 'admin', 'active', v_granter)
      on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
    insert into public.admin_profiles (user_id, granted_by, scopes) values
      (v_verif, v_granter, array['verification']::text[]), (v_safety, v_granter, array['safety']::text[])
      on conflict (user_id) do update set scopes = excluded.scopes, granted_by = excluded.granted_by;

    v_stage := 'act';
    for r in
      select * from (values
        (v_verif,  'select public.resolve_safety_report($1, ''upheld'', ''272 probe resolution'')',          'safety'),
        (v_safety, 'select public.admin_review_verification($1, ''approve'', ''272 probe note'', false)',    'verification'),
        (v_safety, 'select public.admin_review_profile_link($1, ''approve'', ''272 probe note'')',          'verification'),
        (v_safety, 'select public.resolve_safety_report($1, ''upheld'', ''272 probe resolution'')',          null),
        (v_verif,  'select public.admin_review_verification($1, ''approve'', ''272 probe note'', false)',    null),
        (v_verif,  'select public.admin_review_profile_link($1, ''approve'', ''272 probe note'')',          null)
      ) t(who, stmt, needs)
    loop
      perform set_config('request.jwt.claim.sub', r.who::text, true);
      perform set_config('request.jwt.claims', json_build_object('sub', r.who, 'role', 'authenticated')::text, true);
      begin
        execute r.stmt using gen_random_uuid();
        v_err := 'SUCCEEDED';
      exception when others then
        v_err := sqlerrm;
      end;
      if r.needs is not null and v_err not like 'SCOPE_REQUIRED%' then
        raise exception '272: an admin without the % scope reached "%": %', r.needs, r.stmt, v_err;
      end if;
      if r.needs is null and v_err not like 'NOT_FOUND%' then
        raise exception '272: an admin WITH the scope did not get past the check at "%": %', r.stmt, v_err;
      end if;
    end loop;

    raise exception 'scopes-272-probe-rollback';
  exception when others then
    if sqlerrm like 'scopes-272-probe-rollback%' then
      raise notice '272: the safety door refuses a verification-only admin and both verification doors refuse a safety-only admin - rolled back';
    elsif v_stage = 'arrange' then
      raise notice '272: scope probe SKIPPED - could not arrange scoped admins (%)', sqlerrm;
    elsif sqlerrm like '272:%' then
      raise;
    else
      raise exception '272: the scope probe failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;
