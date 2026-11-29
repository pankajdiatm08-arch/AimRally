-- ═══════════════════════════════════════════════════════════════════════
--  013 — Phone verification (S2.3)
--
--  Closes the hardest blocker in the codebase: mentor registration REQUIRES
--  profiles.phone_verified, and until now nothing anywhere set it. On a real
--  database no mentor could register at all. The gate existed; the key did
--  not.
--
--  Design notes that matter:
--
--  · The OTP is stored as a SHA-256 hash, never in plaintext. A leaked
--    database row must not hand someone a working code, and rule 9 already
--    forbids storing secrets in the clear.
--  · Attempts are counted and capped. Six digits is 10^6, which a script
--    exhausts in seconds without a cap.
--  · Rate limiting is a COUNT over recent rows rather than a counter column:
--    a counter needs resetting, and a forgotten reset is an open door.
--  · One VERIFIED phone per person. Enforced by a partial unique index on
--    profiles, so it holds even if a future route forgets to check.
-- ═══════════════════════════════════════════════════════════════════════

create table public.phone_verifications (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,

  -- E.164, normalised at the boundary. Stored so the rate limit can be per
  -- NUMBER, not just per account — otherwise one person with three accounts
  -- gets three times the allowance against the same handset.
  phone        text not null,

  -- SHA-256 of the code. Never the code itself.
  code_hash    text not null,

  attempts     int not null default 0 check (attempts >= 0),
  consumed_at  timestamptz,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now()
);

comment on table public.phone_verifications is
  'One row per OTP issued. The code is stored hashed; attempts are capped; rate limiting counts recent rows per phone number.';
comment on column public.phone_verifications.phone is
  'E.164. Rate limiting keys on this rather than user_id so multiple accounts cannot multiply the allowance for one handset.';

create index idx_phone_verifications_recent
  on public.phone_verifications (phone, created_at desc);
create index idx_phone_verifications_open
  on public.phone_verifications (user_id, created_at desc)
  where consumed_at is null;

-- ── One verified phone per person ─────────────────────────────────────
--  Partial: unverified duplicates are fine (two people may type the same
--  wrong number), but two accounts cannot both END UP verified on one number.
create unique index idx_profiles_one_verified_phone
  on public.profiles (phone)
  where phone_verified = true and phone is not null;

-- ── RLS ───────────────────────────────────────────────────────────────
alter table public.phone_verifications enable row level security;

-- Deliberately NO select policy: nothing about an OTP is a client's
-- business, not even their own hash. All access is through the RPCs below,
-- which are security definer.
create policy phone_verifications_no_client_read on public.phone_verifications
  for select using (false);

-- ═══════════════════════════════════════════════════════════════════════
--  Issue a code. Returns the row id and how many sends remain, never the
--  code — the caller has no legitimate use for it, and returning it would
--  turn any XSS into an account takeover.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.request_phone_otp(
  p_phone     text,
  p_code_hash text,
  p_ttl_secs  int default 600
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_recent int;
  v_taken  uuid;
  v_id     uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  -- Already verified to a DIFFERENT account: stop here rather than letting
  -- them burn attempts on a number they can never claim.
  select id into v_taken
  from public.profiles
  where phone = p_phone and phone_verified = true and id <> v_uid;

  if v_taken is not null then
    raise exception 'PHONE_ALREADY_USED';
  end if;

  select count(*) into v_recent
  from public.phone_verifications
  where phone = p_phone and created_at > now() - interval '1 hour';

  if v_recent >= 3 then
    raise exception 'OTP_RATE_LIMITED';
  end if;

  insert into public.phone_verifications (user_id, phone, code_hash, expires_at)
  values (v_uid, p_phone, p_code_hash, now() + make_interval(secs => p_ttl_secs))
  returning id into v_id;

  return json_build_object(
    'id', v_id,
    'sends_remaining', 3 - (v_recent + 1),
    'expires_in_seconds', p_ttl_secs
  );
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Redeem a code. On success this is the ONLY thing in the system that
--  sets profiles.phone_verified.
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
    raise exception 'OTP_INCORRECT';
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

  return json_build_object('phone_verified', true);
end;
$$;
