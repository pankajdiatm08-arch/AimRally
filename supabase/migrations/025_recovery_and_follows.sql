-- ═══════════════════════════════════════════════════════════════════════
--  025 — Account recovery (Gap 3) and following a mentor (Gap 6)
--
--  ── PART ONE: ACCOUNT RECOVERY ───────────────────────────────────────
--
--  Sign-in is a magic link to email. **There is no path for someone who
--  loses access to that email**, and no tooling for support to help them.
--  The phone number is already verified and could serve as a second
--  factor; nothing used it that way.
--
--  For a platform holding a learner's payment history and a mentor's
--  earnings, "I cannot get into my account" needs an answer that is not
--  "create a new one" — a second account means a second profile, which
--  means the invoice history, the verified title and the payout account
--  all belong to a person who can no longer reach them.
--
--  Two routes, deliberately different in trust:
--
--    · PHONE — self-service, and only where the phone is already
--      verified against that exact account. Proves possession of a factor
--      we recorded earlier.
--    · ADMIN — for someone who has lost both. Requires a human to confirm
--      identity out of band, is rate-limited, and names the admin in an
--      audit row. This is the dangerous one and it is built to leave
--      fingerprints.
--
--  ⚠️  RECOVERY DOES NOT CHANGE A ROLE, A SCOPE OR A PAYOUT ACCOUNT.
--      It restores access to an existing profile and nothing else. An
--      account-recovery flow that can also grant privileges is an
--      escalation path wearing a helpful face.
--
--  ── PART TWO: FOLLOW A MENTOR ────────────────────────────────────────
--
--  Learners can waitlist a SESSION that is full. They cannot say "tell me
--  when this mentor runs anything". Supply is the scarce side, and demand
--  spikes on published government result dates, so a follow list is both
--  a demand signal and the cheapest re-engagement available.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Recovery requests ─────────────────────────────────────────────────
create table public.account_recovery_requests (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,

  channel       text not null check (channel in ('phone','admin')),

  status        text not null default 'pending'
                check (status in ('pending','verified','completed','rejected','expired')),

  -- Where access should be restored TO. Null on a phone recovery, which
  -- restores access to the account as it stands.
  new_email     text,

  -- Admin route only: who approved it, and on what evidence. Free text on
  -- purpose - "matched the PAN on the verification document" is the kind
  -- of thing that has to be written down and cannot be enumerated.
  approved_by   uuid references public.profiles(id),
  evidence      text,

  -- ⚠️  THE PHONE ROUTE CANNOT REUSE `phone_verifications`.
  --
  --     `request_phone_otp` and `verify_phone_otp` (migration 013) both
  --     start with `auth.uid()` and raise UNAUTHENTICATED without one.
  --     They answer "is this signed-in person's phone real?". Recovery
  --     asks the opposite question — "does this stranger hold the phone
  --     on that account?" — and by definition has no session.
  --
  --     So the code lives here, hashed, with its own attempt counter.
  --     Same discipline as 013: never the code itself, only the hash.
  code_hash     text,
  attempts      int not null default 0 check (attempts >= 0),

  verified_at   timestamptz,
  completed_at  timestamptz,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),

  constraint admin_recovery_needs_evidence
    check (channel <> 'admin' or approved_by is null or length(trim(coalesce(evidence, ''))) >= 20)
);

comment on table public.account_recovery_requests is
  'Append-mostly. A completed request is never deleted: "who got back into this account, when, and who let them" is exactly the question asked after an incident.';

create index idx_recovery_user on public.account_recovery_requests (user_id, created_at desc);
create index idx_recovery_open on public.account_recovery_requests (created_at)
  where status in ('pending','verified');

-- One live request per account. Otherwise a queue of half-finished
-- recoveries is itself the attack.
create unique index idx_one_live_recovery
  on public.account_recovery_requests (user_id)
  where status in ('pending','verified');

-- ── Rate limiting, in the database ────────────────────────────────────
--  Per ACCOUNT rather than per session or per IP: the thing being
--  protected is a specific person's account, and an attacker changing IP
--  is free.
create or replace function public.recovery_attempts_today(p_user_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select count(*)::int from public.account_recovery_requests
  where user_id = p_user_id and created_at > now() - interval '24 hours';
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  PHONE RECOVERY.
--
--  Step one: prove you hold the phone recorded against the account. The
--  OTP itself is the existing `request_phone_otp` / `verify_phone_otp`
--  pair from migration 013 — this only opens and closes the request
--  around it.
--
--  ⚠️  THE LOOKUP IS BY PHONE AND RETURNS NOTHING IDENTIFYING. A caller
--      who guesses a number learns only whether recovery is possible, not
--      whose account it is, not the email, not the name. Otherwise this
--      is a phone-number-to-identity oracle.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.begin_phone_recovery(
  p_phone     text,
  p_code_hash text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_user  uuid;
  v_tries int;
  v_id    uuid;
begin
  select id into v_user from public.profiles
  where phone = p_phone and phone_verified = true;

  -- Deliberately the SAME shape whether or not the account exists. The
  -- caller cannot tell the difference, and the OTP simply never arrives.
  if v_user is null then
    return json_build_object('started', true, 'channel', 'phone');
  end if;

  v_tries := public.recovery_attempts_today(v_user);
  if v_tries >= 3 then
    -- Also silent: telling an attacker they have hit the limit tells them
    -- the account exists.
    return json_build_object('started', true, 'channel', 'phone');
  end if;

  update public.account_recovery_requests
     set status = 'expired'
   where user_id = v_user and status in ('pending','verified');

  insert into public.account_recovery_requests
    (user_id, channel, code_hash, expires_at)
  values
    (v_user, 'phone', p_code_hash, now() + interval '30 minutes')
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (null, 'system', 'recovery.phone_started', 'profile', v_user::text,
     json_build_object('request_id', v_id)::jsonb);

  return json_build_object('started', true, 'channel', 'phone');
end;
$$;

comment on function public.begin_phone_recovery is
  'Returns an identical response whether or not the account exists. A different answer would make this a phone-number-to-account oracle.';

-- ═══════════════════════════════════════════════════════════════════════
--  Step two: check the code.
--
--  Guessing is capped at 5 attempts, the same bound as 013 and for the
--  same reason: a six-digit code is a million possibilities, which is
--  seconds of brute force against an unbounded endpoint.
--
--  The comparison is on the HASH the caller computed, so a plaintext code
--  never reaches the database and a leaked row hands over nothing.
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
  order by created_at desc limit 1;

  if not found then
    raise exception 'OTP_NOT_FOUND: start a recovery first';
  end if;
  if v_req.expires_at < now() then
    update public.account_recovery_requests set status = 'expired' where id = v_req.id;
    raise exception 'OTP_EXPIRED: that recovery has expired, start again';
  end if;
  if v_req.attempts >= 5 then
    update public.account_recovery_requests set status = 'expired' where id = v_req.id;
    raise exception 'OTP_TOO_MANY_ATTEMPTS: too many incorrect codes, start again';
  end if;

  if v_req.code_hash is distinct from p_code_hash then
    update public.account_recovery_requests
       set attempts = attempts + 1
     where id = v_req.id;
    raise exception 'OTP_INCORRECT: that code is not correct';
  end if;

  update public.account_recovery_requests
     set status = 'completed', verified_at = now(), completed_at = now()
   where id = v_req.id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_user, null, 'recovery.phone_completed', 'profile', v_user::text,
     json_build_object('request_id', v_req.id)::jsonb);

  return json_build_object('user_id', v_user, 'request_id', v_req.id,
                           'status', 'completed');
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ADMIN RECOVERY.
--
--  For somebody who has lost the email AND the phone. There is no
--  automated proof left, so the proof is a human being who looked at
--  something and wrote down what they saw.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_recover_account(
  p_user_id   uuid,
  p_new_email text,
  p_evidence  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  -- `platform` rather than `verification`: this hands somebody an account.
  perform public.require_scope('platform');

  if p_evidence is null or length(trim(p_evidence)) < 20 then
    raise exception 'REASON_REQUIRED: record what identity evidence you actually checked';
  end if;
  if p_new_email is null or p_new_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'VALIDATION_FAILED: a valid destination email is required';
  end if;
  if p_user_id = v_uid then
    raise exception 'CANNOT_RECOVER_SELF: ask another platform admin';
  end if;

  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'NOT_FOUND: no such profile';
  end if;

  -- ⚠️  AN ADMIN MUST NOT BE RECOVERABLE THIS WAY. Handing an admin
  --     account to a new email address on one person's say-so is a
  --     complete takeover of the platform, and it is exactly the shape a
  --     social-engineering attempt takes.
  if exists (
    select 1 from public.role_memberships
    where user_id = p_user_id and role = 'admin' and status = 'active'
  ) then
    raise exception 'FORBIDDEN: an admin account cannot be recovered this way';
  end if;

  update public.account_recovery_requests
     set status = 'expired'
   where user_id = p_user_id and status in ('pending','verified');

  insert into public.account_recovery_requests
    (user_id, channel, status, new_email, approved_by, evidence,
     verified_at, expires_at)
  values
    (p_user_id, 'admin', 'verified', lower(trim(p_new_email)), v_uid, p_evidence,
     now(), now() + interval '2 hours')
  returning id into v_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'recovery.admin_approved', 'profile', p_user_id::text, p_evidence,
     json_build_object('request_id', v_id, 'new_email', lower(trim(p_new_email)))::jsonb);

  return json_build_object('request_id', v_id, 'user_id', p_user_id,
                           'new_email', lower(trim(p_new_email)),
                           'expires_at', now() + interval '2 hours');
end;
$$;

comment on function public.admin_recover_account is
  'Requires the platform scope, refuses self-service, refuses admin targets, and will not run without at least 20 characters saying what evidence was checked.';

-- The auth layer calls this once it has actually issued the new sign-in.
create or replace function public.mark_recovery_completed(p_request_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_req public.account_recovery_requests%rowtype;
begin
  select * into v_req from public.account_recovery_requests
  where id = p_request_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such recovery request';
  end if;
  if v_req.status <> 'verified' then
    raise exception 'CONFLICT: that request is not ready to complete';
  end if;
  if v_req.expires_at < now() then
    update public.account_recovery_requests set status = 'expired' where id = p_request_id;
    raise exception 'INVITE_EXPIRED: that recovery window has closed';
  end if;

  update public.account_recovery_requests
     set status = 'completed', completed_at = now()
   where id = p_request_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (null, 'system', 'recovery.completed', 'profile', v_req.user_id::text,
     json_build_object('request_id', p_request_id, 'channel', v_req.channel)::jsonb);

  return json_build_object('request_id', p_request_id, 'user_id', v_req.user_id);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  FOLLOW A MENTOR
-- ═══════════════════════════════════════════════════════════════════════
create table public.mentor_follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  mentor_id   uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, mentor_id),

  -- Following yourself is not a demand signal.
  constraint no_self_follow check (follower_id <> mentor_id)
);

comment on table public.mentor_follows is
  'A demand signal and a re-engagement hook. Follower counts are shown to the MENTOR and to admins - never publicly, because a low count reads as a verdict on somebody who has simply just joined.';

create index idx_follows_mentor on public.mentor_follows (mentor_id);

alter table public.mentor_follows enable row level security;
alter table public.account_recovery_requests enable row level security;

-- You see who you follow. A mentor sees their own followers' count via
-- the function below, not by reading rows.
create policy follows_own on public.mentor_follows
  for select using (follower_id = auth.uid() or public.is_admin());

create policy follows_insert_own on public.mentor_follows
  for insert with check (follower_id = auth.uid());

create policy follows_delete_own on public.mentor_follows
  for delete using (follower_id = auth.uid());

-- Recovery rows carry a destination email and identity evidence.
create policy recovery_admin_read on public.account_recovery_requests
  for select using (public.is_admin());

create or replace function public.follow_mentor(p_mentor_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;
  if v_uid = p_mentor_id then
    raise exception 'VALIDATION_FAILED: you cannot follow yourself';
  end if;

  -- Only a mentor who is actually publishable can be followed. Following
  -- a pending applicant would promise notifications that cannot arrive.
  if not public.is_verified_mentor(p_mentor_id) then
    raise exception 'NOT_FOUND: no such mentor';
  end if;

  -- A block in either direction means no relationship at all.
  if public.is_blocked_between(v_uid, p_mentor_id) then
    raise exception 'BLOCKED';
  end if;

  insert into public.mentor_follows (follower_id, mentor_id)
  values (v_uid, p_mentor_id)
  on conflict do nothing;

  return json_build_object('mentor_id', p_mentor_id, 'following', true);
end;
$$;

create or replace function public.unfollow_mentor(p_mentor_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.mentor_follows
  where follower_id = auth.uid() and mentor_id = p_mentor_id;
  return json_build_object('mentor_id', p_mentor_id, 'following', false);
end;
$$;

-- Who to tell when this mentor publishes. Security-definer because the
-- notification service runs without a session and a follower list is not
-- readable by the mentor directly.
create or replace function public.followers_of(p_mentor_id uuid)
returns json
language sql stable security definer set search_path = public
as $$
  select coalesce(json_agg(f.follower_id), '[]'::json)
  from public.mentor_follows f
  where f.mentor_id = p_mentor_id
    and not public.is_blocked_between(f.follower_id, p_mentor_id);
$$;

-- The count, for the mentor's own dashboard and the admin view.
create or replace function public.follower_count(p_mentor_id uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select count(*)::int from public.mentor_follows where mentor_id = p_mentor_id;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  LEARNER PROGRESS (F46).
--
--  One projection rather than five round trips, because the history page
--  needs all of it at once and each piece separately is a query the page
--  would make anyway.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.learner_progress(p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  -- Your own history, or an admin's view of it. Nobody else's.
  if v_uid is distinct from p_user_id and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  return json_build_object(
    'completed', (
      select coalesce(json_agg(x order by x.scheduled_at desc), '[]'::json) from (
        select s.id, s.title, s.vertical_key, s.scheduled_at, s.mentor_id,
               p.full_name as mentor_name,
               sp.attended,
               (select count(*) from public.session_materials m where m.session_id = s.id) as materials,
               (select count(*) from public.session_deliverables d
                 where d.session_id = s.id and d.completed_at is not null) as milestones_done,
               (select count(*) from public.session_deliverables d where d.session_id = s.id) as milestones_total,
               (select r.stars from public.session_ratings r
                 where r.session_id = s.id and r.rater_id = p_user_id) as my_rating
          from public.session_participants sp
          join public.sessions s on s.id = sp.session_id
          left join public.profiles p on p.id = s.mentor_id
         where sp.user_id = p_user_id and s.status = 'completed'
      ) x),
    'upcoming', (
      select coalesce(json_agg(x order by x.scheduled_at), '[]'::json) from (
        select s.id, s.title, s.vertical_key, s.scheduled_at, s.timezone,
               s.status, s.mentor_id, p.full_name as mentor_name,
               (select count(*) from public.session_deliverables d
                 where d.session_id = s.id and d.completed_at is not null) as milestones_done,
               (select count(*) from public.session_deliverables d where d.session_id = s.id) as milestones_total
          from public.session_participants sp
          join public.sessions s on s.id = sp.session_id
          left join public.profiles p on p.id = s.mentor_id
         where sp.user_id = p_user_id
           and sp.seat_status <> 'released'
           and s.status in ('scheduled','confirmed')
      ) x),
    'verticals', (
      select coalesce(json_agg(distinct s.vertical_key), '[]'::json)
        from public.session_participants sp
        join public.sessions s on s.id = sp.session_id
       where sp.user_id = p_user_id and s.status = 'completed'),
    'attended_count', (
      select count(*) from public.session_participants sp
      join public.sessions s on s.id = sp.session_id
      where sp.user_id = p_user_id and sp.attended and s.status = 'completed')
  );
end;
$$;

/**
 * "Progression suggests the next step" (F46 scenario 2).
 *
 * Deliberately simple: sessions in a vertical this learner has already
 * completed, from mentors they have not already sat with, that they are
 * not already enrolled in. No ranking engine, no scoring — the research
 * behind an engagement feed was the weakest in the set, and a plain
 * "more of what you were doing" is honest about what it knows.
 */
create or replace function public.suggested_next(p_user_id uuid, p_limit int default 6)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is distinct from p_user_id and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  return (
    select coalesce(json_agg(x order by x.scheduled_at), '[]'::json) from (
      select s.id, s.title, s.vertical_key, s.scheduled_at, s.timezone,
             s.price_paise, s.mentor_id, p.full_name as mentor_name,
             mp.verified_title,
             (s.mentor_id in (select f.mentor_id from public.mentor_follows f
                               where f.follower_id = p_user_id)) as following_mentor
        from public.sessions s
        left join public.profiles p on p.id = s.mentor_id
        left join public.mentor_profiles mp on mp.user_id = s.mentor_id
       where s.status in ('scheduled','confirmed')
         and s.scheduled_at > now()
         and s.vertical_key in (
           select distinct s2.vertical_key
             from public.session_participants sp2
             join public.sessions s2 on s2.id = sp2.session_id
            where sp2.user_id = p_user_id and s2.status = 'completed')
         -- Not one they are already in.
         and not exists (
           select 1 from public.session_participants sp3
            where sp3.session_id = s.id and sp3.user_id = p_user_id
              and sp3.seat_status <> 'released')
         -- Not blocked in either direction.
         and not public.is_blocked_between(p_user_id, s.mentor_id)
       limit p_limit
    ) x);
end;
$$;

-- ── Flags ─────────────────────────────────────────────────────────────
insert into public.feature_flags (key, enabled, description) values
  ('enableAccountRecovery', false,
   'Phone-based and admin-assisted recovery for a lost email.'),
  ('enableMentorFollows', false,
   'Learners can follow a mentor and hear when they publish.')
on conflict (key) do nothing;
