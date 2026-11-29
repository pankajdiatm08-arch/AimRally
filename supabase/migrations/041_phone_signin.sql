-- ═══════════════════════════════════════════════════════════════════════
--  041 — SIGN IN (AND SIGN UP) BY PHONE, NOT ONLY BY EMAIL
--
--  Every existing phone mechanism in this codebase requires a session
--  first: `request_phone_otp`/`verify_phone_otp` (013) raise UNAUTHENTICATED
--  without `auth.uid()`, because they verify a number FOR an already
--  signed-in person. Account recovery (025) has no session either, but it
--  deliberately requires the number to already belong to a verified
--  account — recovery restores access, it does not create it.
--
--  Nothing in the codebase lets somebody with NO account and NO email sign
--  up with just a phone number, which is the ordinary path for a large
--  share of the market this product is built for (CLAUDE.md: India-first).
--
--  ⚠️  THIS TABLE HAS NO `user_id`, DELIBERATELY. Unlike `phone_verifications`
--      (013), the phone here may not belong to anyone yet — that is the
--      entire feature. The challenge is keyed on the phone number alone.
--
--  ⚠️  A MATCH REQUIRES `phone_verified = true` ON THE EXISTING ROW. A
--      profile can carry an unverified `phone` value (typed once, never
--      confirmed) without it being safe to treat as proof of identity — the
--      same reasoning `request_phone_otp` already uses when deciding
--      whether a number is "taken". Matching on an unverified phone would
--      let someone sign in as whoever happened to type that number first.
--
--  ⚠️  MINTING THE ACTUAL SESSION IS APPLICATION-LAYER, NOT SQL, AND IS THE
--      SAME UNVERIFIED PIECE ALREADY FLAGGED FOR ACCOUNT RECOVERY (025).
--      `auth.users` is GoTrue's table; creating a row or minting a session
--      for one needs the Admin API (`auth.admin.createUser`,
--      `auth.admin.generateLink`), which cannot be called from plpgsql and
--      has never run against a live Supabase project. This migration is the
--      READ/WRITE half only — it decides "does this phone belong to
--      someone, and is the code correct" and returns a plain verdict. See
--      `src/lib/auth/phoneSignIn.ts` for the rest, and STATUS.md for the
--      same caveat J4 already carries.
-- ═══════════════════════════════════════════════════════════════════════

create table public.phone_signin_challenges (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,
  code_hash   text not null,
  attempts    int not null default 0,
  consumed_at timestamptz,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

create index idx_phone_signin_phone_time on public.phone_signin_challenges (phone, created_at desc);

alter table public.phone_signin_challenges enable row level security;
-- No policy is granted. This table is reached only through the two
-- security-definer RPCs below, by a caller with no session — default deny
-- is correct and total here, the same as `account_recovery_requests`.

/**
 * Start a phone sign-in. No `auth.uid()` check — this is reachable by
 * design with no session at all.
 *
 * Unlike account recovery, this does NOT need to hide whether the number
 * has an account: sign-up flows routinely reveal "you already have an
 * account, sign in instead", and that is not the oracle recovery has to
 * guard against — recovery's risk is regaining access to SOMEONE ELSE's
 * account, which does not apply to a fresh sign-up attempt.
 */
create or replace function public.request_phone_signin(
  p_phone text, p_code_hash text, p_ttl_secs int default 600
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_recent int;
  v_id     uuid;
begin
  select count(*) into v_recent
    from public.phone_signin_challenges
   where phone = p_phone and created_at > now() - interval '1 hour';

  if v_recent >= 3 then
    raise exception 'OTP_RATE_LIMITED';
  end if;

  insert into public.phone_signin_challenges (phone, code_hash, expires_at)
  values (p_phone, p_code_hash, now() + make_interval(secs => p_ttl_secs))
  returning id into v_id;

  return json_build_object(
    'id', v_id,
    'sends_remaining', 3 - (v_recent + 1),
    'expires_in_seconds', p_ttl_secs
  );
end;
$$;

/**
 * Check the code. Returns a VERDICT ONLY — no session, no row written to
 * `profiles` or `auth.users`. `matched` and `existing_user_id` tell the
 * application layer whether to sign an existing person in or start a
 * brand-new profile for this phone.
 */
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
    raise exception 'OTP_INCORRECT';
  end if;

  update public.phone_signin_challenges set consumed_at = now() where id = v_row.id;

  -- ⚠️  VERIFIED ONLY. An unverified `phone` value on someone else's row
  --     must never be treated as proof that THIS caller is that person.
  select id into v_user_id
    from public.profiles
   where phone = p_phone and phone_verified = true
   limit 1;

  return json_build_object(
    'matched', v_user_id is not null,
    'existing_user_id', v_user_id
  );
end;
$$;
