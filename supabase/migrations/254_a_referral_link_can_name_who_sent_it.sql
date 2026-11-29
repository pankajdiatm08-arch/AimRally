-- ═══════════════════════════════════════════════════════════════════════
-- 254 · A REFERRAL LINK CAN NAME WHO SENT IT, BY FIRST NAME, BEHIND A SWITCH
-- ═══════════════════════════════════════════════════════════════════════
--
-- Owner review item: a visitor who arrives through `/r/<CODE>` should see
-- "<First name> invited you". `src/app/r/[code]/route.ts` already keeps the
-- code in an httpOnly first-party cookie (`mentorpool_referral`), but nothing
-- resolved a code to a person, and nothing could: `referral_codes` is
-- readable only by its owner (028, `referral_codes_own`) and `profiles` only
-- by its subject (006). So this adds ONE narrow projection and ONE switch.
-- The banner is application code (`src/components/referrals/
-- ReferralInviteBanner.tsx`, via `store().discovery.referralInviterName`).
--
-- ── WHAT `referral_inviter_preview` RETURNS ──────────────────────────────
--
-- One `text`: the FIRST WORD of the code owner's `profiles.full_name`, at
-- most 40 characters. NULL for every other outcome, and the caller cannot
-- tell the NULLs apart:
--
--   · either switch resolves off for the caller (see THE SWITCH below);
--   · the code is not the shape `my_referral_code` mints (028: eight
--     upper-hex characters from a uuid). The redirect route accepts
--     [A-Z0-9]{4,16}, so the narrower shape is enforced HERE, before the
--     lookup. Input is normalised exactly as `claim_referral` normalises it,
--     `upper(trim(...))`;
--   · no such code;
--   · the owner has no ACTIVE role membership, or has ANY membership that is
--     `suspended` or `revoked`. `profiles` has no status column; suspension
--     lives on `role_memberships` (002, 017). Any suspended or revoked role
--     withholds the name, not only the learner one: a partner suspended for
--     upheld safety reports must not be introduced to a stranger by name;
--   · the owner has asked to be deleted (`deletion_requests`, any status but
--     `cancelled`). Somebody leaving is not somebody to introduce;
--   · the first word contains `@` or a digit. `full_name` is free text and
--     some accounts hold an email address or a phone number in it. Withheld
--     rather than shown: rule 7, fail closed on safety.
--
-- Never the id, username, surname, email or phone. `language sql` so every
-- identifier is resolved at CREATE time (223's reasoning: the plpgsql family
-- that "applied and could not run" shipped seven times), no `returns table`
-- so no output-name ambiguity, and one SELECT so no branch stays cold.
--
-- ── THE PRIVACY TRADE, STATED BECAUSE IT REVERSES A DECISION IN 028 ──────
--
-- 028's `claim_referral` returns false for an unknown code instead of
-- raising, and says why: "telling them the code was wrong tells an attacker
-- which codes exist". THIS FUNCTION CANNOT KEEP THAT PROPERTY. A name appears
-- or it does not, and that difference IS the existence of the code. The
-- reversal is deliberate and bounded:
--
--   · WHAT LEAKS is one word, the first name, with nothing to attach it to.
--   · WHOSE CODES: a code exists only once its owner opened /referrals
--     (`my_referral_code` mints it on first call), and its only purpose is
--     to be handed to somebody. A visitor holding one almost always got it
--     from its owner, on purpose.
--   · ENUMERATION IS POSSIBLE AND IS ACCEPTED, NOT DENIED. Codes are eight
--     hex characters: 16^8 = 4,294,967,296. That is NOT 223's 2^122 invite
--     token. This function is executable with the public anon key directly,
--     past any application rate limit, so a patient caller harvests first
--     names at (codes issued / 4.29e9) per guess. Lengthening codes is the
--     forward fix if that stops being acceptable; it is a product decision,
--     because /referrals promises "it never changes".
--   · THAT IS WHY IT SHIPS OFF AND IS THE OWNER'S SWITCH. Turning it on is
--     accepting the above.
--
-- ⚠️  BEFORE SWITCHING IT ON: /referrals should tell the sharer that people
--     who open their link see their first name. That page is application
--     code and is not changed here.
--
-- ── THE SWITCH ───────────────────────────────────────────────────────────
--
-- `enableReferralInviterName`, a CHILD of `enableReferralDeepLinks` (101):
-- with deep links off no cookie is ever set, and a name must not appear for
-- a link the product no longer honours.
--
-- ⚠️  SHIPS OFF THE WAY THIS SCHEMA REQUIRES: `rollout = 'none'`. `enabled`
--     is derived by `sync_flag_rollout` (125) on insert AND update, and
--     writing it is discarded. 177 shipped a flag ON by writing
--     `enabled = false` beside the column default `rollout = 'all'`.
-- ⚠️  AUDIENCES, DECIDED: ALL THREE NULL — every audience inherits the master.
--     The first draft had learner/mentor an explicit FALSE ("a signed-in
--     person already has an account"), but the person who SHARES a link is
--     signed in, and /referrals must tell them "people who open your link see
--     your first name" whenever visitors can see it — with a false learner
--     audience that notice could never appear, so a sharer would be named
--     without being told. Keeping signed-in people from seeing the BANNER is
--     done where it belongs: the layout mounts it only for signed-out
--     visitors, and the banner re-checks identity itself. A signed-in caller
--     of the function gets exactly what an anonymous one gets (a first name
--     for a code they hold), so no audience is exposed to anything more.
-- ⚠️  `flag_on_for_me` does NOT walk `parent_key` (only the payload resolver
--     does, 164/169), so the function checks the parent BY NAME as well, the
--     way 246 checks Promote before Promote insights. Both layers, so
--     neither depends on the other being remembered.
--
-- ── GRANTS ───────────────────────────────────────────────────────────────
--
-- `revoke ... from public` does NOT remove Supabase's default grants to
-- anon, authenticated and service_role (225). The grants below are therefore
-- deliberate and named: anon is THE POINT (the visitor has no account),
-- authenticated so a signed-in caller gets the same audience-gated NULL
-- rather than a permission error, service_role for parity with 223.
-- `npm run qa:anon-surface` lists this function as decided (254).
-- ═══════════════════════════════════════════════════════════════════════

insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableReferralInviterName',
  'Name the person who shared a referral link',
  'A signed-out visitor who arrived through a referral link sees who invited them, by first name only, with one link to sign in or join. Never a surname, username, email or phone, and nothing at all for an unknown code or a suspended or departing account. Showing a name reveals that a code exists, which claiming a referral never does. Needs referral deep links on. Signed-in people never see it.',
  'growth', 'medium', 'beta',
  'none', null, null, null,
  false, true, 'enableReferralDeepLinks'
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  is_connected = excluded.is_connected,
  parent_key = excluded.parent_key;

create or replace function public.referral_inviter_preview(p_code text)
returns text
language sql stable security definer set search_path = public as $$
  select case
    -- The parent first, then the leaf. Both by name: flag_on_for_me does
    -- not walk parent_key.
    when not public.flag_on_for_me('enableReferralDeepLinks') then null
    when not public.flag_on_for_me('enableReferralInviterName') then null
    -- The shape my_referral_code mints (028), refused before any lookup.
    when p_code is null or upper(btrim(p_code)) !~ '^[0-9A-F]{8}$' then null
    else (
      select left(w.first_word, 40)
        from public.referral_codes rc
        join public.profiles p on p.id = rc.user_id
        -- A no-break space separates words too, or "Asha<NBSP>Verma" would
        -- be one "first word" and carry the surname with it.
        cross join lateral (
          select substring(replace(p.full_name, chr(160), ' ') from '[^[:space:]]+') as first_word
        ) w
       where rc.code = upper(btrim(p_code))
         and w.first_word is not null
         -- An email address or a phone number is not a first name to show.
         and w.first_word !~ '[@0-9]'
         and exists (
           select 1 from public.role_memberships rm
            where rm.user_id = rc.user_id and rm.status = 'active'
         )
         and not exists (
           select 1 from public.role_memberships rm
            where rm.user_id = rc.user_id and rm.status in ('suspended', 'revoked')
         )
         and not exists (
           select 1 from public.deletion_requests d
            where d.user_id = rc.user_id and d.status <> 'cancelled'
         )
    )
  end;
$$;

comment on function public.referral_inviter_preview(text) is
  'First word of the referral code owner''s full_name (max 40 chars) for the signed-out "X invited you" bar, or NULL: switch off (enableReferralInviterName or its parent enableReferralDeepLinks), malformed or unknown code, owner without an active role or with any suspended/revoked role, owner with a deletion request, or a first word containing @ or a digit. Never returns id, username, surname, email or phone. Reveals that a code exists - see 254.';

revoke all on function public.referral_inviter_preview(text) from public;
grant execute on function public.referral_inviter_preview(text) to anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · THE SWITCH EXISTS, IS OFF, AND CANNOT REACH A SIGNED-IN PERSON
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare f record;
begin
  select * into f from public.feature_flags where key = 'enableReferralInviterName';
  if not found then raise exception '254: enableReferralInviterName was not created'; end if;
  if f.rollout <> 'none' then raise exception '254: shipped with rollout %, not none', f.rollout; end if;
  if f.enabled then raise exception '254: enabled is true - sync_flag_rollout should have derived false'; end if;
  if f.learner_enabled is not null or f.mentor_enabled is not null then
    raise exception '254: a signed-in audience must inherit (null), so /referrals can tell the sharer';
  end if;
  if f.anonymous_enabled is not null then raise exception '254: the anonymous audience must inherit (null)'; end if;
  if f.parent_key is distinct from 'enableReferralDeepLinks' then
    raise exception '254: parent_key is %, not enableReferralDeepLinks', coalesce(f.parent_key, '<null>');
  end if;
  if f.is_connected is distinct from true then raise exception '254: is_connected must be true - the banner reads it'; end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · CALLABLE, NO FIXTURE NEEDED, SO IT CANNOT BE SKIPPED
--
--  Arguments that cannot write: a well-formed code that is guaranteed to
--  belong to nobody, and malformed ones. With both switches flipped on
--  inside a savepoint that is always rolled back, the body runs through the
--  flag gates, the format gate and the lookup. The grant is asserted rather
--  than assumed - an anon-facing projection anon cannot execute fixes
--  nothing. (PGlite re-grants every function after the chain, so on PGlite
--  this assertion is weak; on Supabase it is real.)
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_nobody text;
  v_bad    text;
  v_stage  text := 'as shipped';
  v_child  text;
  v_parent text;
  v_parent_before text;
begin
  if not has_function_privilege('anon', 'public.referral_inviter_preview(text)', 'execute') then
    raise exception '254: anon cannot execute referral_inviter_preview - a signed-out visitor is who it is for';
  end if;
  if not has_function_privilege('authenticated', 'public.referral_inviter_preview(text)', 'execute') then
    raise exception '254: authenticated cannot execute referral_inviter_preview';
  end if;

  select ff.rollout into v_parent_before from public.feature_flags ff where ff.key = 'enableReferralDeepLinks';

  loop
    v_nobody := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    exit when not exists (select 1 from public.referral_codes rc where rc.code = v_nobody);
  end loop;

  begin
    -- As shipped: the leaf is off, so nothing is named whatever the code.
    if public.referral_inviter_preview(v_nobody) is not null then
      raise exception '254: answered a name with the switch off';
    end if;

    -- Both switches on, signed out (auth.uid() is null in a migration).
    v_stage := 'switched on';
    update public.feature_flags set rollout = 'all', anonymous_enabled = true
     where key = 'enableReferralDeepLinks';
    update public.feature_flags set rollout = 'all'
     where key = 'enableReferralInviterName';

    if public.referral_inviter_preview(v_nobody) is not null then
      raise exception '254: an unknown well-formed code answered a name';
    end if;
    if public.referral_inviter_preview(null::text) is not null then
      raise exception '254: a null code answered a name';
    end if;
    foreach v_bad in array array['', '   ', 'ABC', 'ZZZZZZZZ', 'ABCDEF123', 'ABCDEF1', 'ABCD-EF1'] loop
      if public.referral_inviter_preview(v_bad) is not null then
        raise exception '254: the malformed code "%" answered a name', v_bad;
      end if;
    end loop;

    raise exception 'referral-254-probe-rollback';
  exception when others then
    if sqlerrm like 'referral-254-probe-rollback%' then
      raise notice '254: referral_inviter_preview ran off and on without a fixture, and was rolled back';
    elsif sqlerrm like '254:%' then
      raise;
    else
      raise exception '254: referral_inviter_preview is not callable (%): % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;

  -- The flips were undone.
  select ff.rollout into v_child from public.feature_flags ff where ff.key = 'enableReferralInviterName';
  select ff.rollout into v_parent from public.feature_flags ff where ff.key = 'enableReferralDeepLinks';
  if v_child <> 'none' then raise exception '254: the probe left the switch at % - the rollback did not take', v_child; end if;
  if v_parent is distinct from v_parent_before then
    raise exception '254: the probe moved enableReferralDeepLinks from % to % - the rollback did not take', v_parent_before, v_parent;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 3 · THE FAR END: A DISPOSABLE SHARER, EVERY REFUSAL, ROLLED BACK
--
--  Arrange and act are ONE block: a `begin ... exception ... end` that
--  finishes without raising COMMITS its savepoint (214). `v_stage` tells the
--  handler which half failed; a plpgsql variable survives the abort.
--
--  211's lesson: the fixture is built here, NOTHING is deleted to tidy up,
--  and the rollback IS the cleanup. The sentinel is lower case because
--  `codes.test.ts` treats a SCREAMING_SNAKE raise as an API error code.
--
--  ⚠️  A FIXTURE THAT CANNOT BE BUILT IS A NOTICE, NOT A PASS. On a harness
--      whose auth.users shim lacks a column 005's on_auth_user_created
--      trigger reads, the arrange step fails and this block reports SKIPPED.
--      PROOF 2 above still ran.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_sharer  uuid := gen_random_uuid();
  v_viewer  uuid := gen_random_uuid();
  v_code    text;
  v_res     text;
  v_long    text := repeat('Abcdefghij', 6);
  v_stage   text := 'arrange';
  v_parent_before text;
begin
  select ff.rollout into v_parent_before from public.feature_flags ff where ff.key = 'enableReferralDeepLinks';

  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    loop
      v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
      exit when not exists (select 1 from public.referral_codes rc where rc.code = v_code);
    end loop;

    insert into auth.users (id) values (v_sharer), (v_viewer);
    insert into public.profiles (id, full_name) values
      (v_sharer, '  Asha   Verma Referral254probe '),
      (v_viewer, 'Viewer Referral254probe')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status) values
      (v_sharer, 'learner', 'active'),
      (v_viewer, 'learner', 'active')
      on conflict (user_id, role) do update set status = excluded.status;
    insert into public.referral_codes (user_id, code) values (v_sharer, v_code);
    -- Present in the table but NOT the shape my_referral_code mints. If a
    -- real row already holds it, the format assertion below still holds.
    insert into public.referral_codes (user_id, code) values (v_viewer, 'ZQ254ZQX')
      on conflict do nothing;

    -- Both switches on, and the parent's visitor audience pinned on, for
    -- the rest of the block, so the probe does not depend on whatever QA's
    -- console currently says. Rolled back with everything else.
    update public.feature_flags set rollout = 'all', anonymous_enabled = true
     where key = 'enableReferralDeepLinks';
    update public.feature_flags set rollout = 'all'
     where key = 'enableReferralInviterName';

    -- ── Act ──────────────────────────────────────────────────────────
    v_stage := 'act';

    -- The first word, and nothing after it.
    v_res := public.referral_inviter_preview(v_code);
    if v_res is distinct from 'Asha' then
      raise exception '254: expected the first name Asha, got %', coalesce(v_res, '<null>');
    end if;

    -- Normalised as claim_referral normalises: surrounding spaces, any case.
    v_res := public.referral_inviter_preview('  ' || lower(v_code) || ' ');
    if v_res is distinct from 'Asha' then
      raise exception '254: a lower-case, padded code should still name Asha, got %', coalesce(v_res, '<null>');
    end if;

    -- In the table, wrong shape: refused before it is looked up.
    if public.referral_inviter_preview('ZQ254ZQX') is not null then
      raise exception '254: a code that is not eight hex characters answered a name';
    end if;

    -- The leaf off.
    update public.feature_flags set rollout = 'none' where key = 'enableReferralInviterName';
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: named the sharer with enableReferralInviterName off';
    end if;
    update public.feature_flags set rollout = 'all' where key = 'enableReferralInviterName';

    -- The parent off: no deep links, no name, whatever the leaf says.
    update public.feature_flags set rollout = 'none' where key = 'enableReferralDeepLinks';
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: named the sharer with enableReferralDeepLinks off';
    end if;
    update public.feature_flags set rollout = 'all' where key = 'enableReferralDeepLinks';

    -- A signed-in learner gets exactly what an anonymous caller gets (the
    -- audiences inherit) — a first name and nothing more.
    perform set_config('request.jwt.claim.sub', v_viewer::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_viewer::text, 'role', 'authenticated')::text, true);
    v_res := public.referral_inviter_preview(v_code);
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    if v_res is distinct from 'Asha' then
      raise exception '254: a signed-in caller got % rather than the same first name as a signed-out one', coalesce(v_res, '<null>');
    end if;

    -- Back to signed out, still named.
    if public.referral_inviter_preview(v_code) is distinct from 'Asha' then
      raise exception '254: the name did not come back after the signed-in check';
    end if;

    -- Suspended.
    update public.role_memberships set status = 'suspended' where user_id = v_sharer and role = 'learner';
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: named a suspended account';
    end if;
    update public.role_memberships set status = 'active' where user_id = v_sharer and role = 'learner';

    -- Any revoked role withholds the name, not only the learner one.
    insert into public.role_memberships (user_id, role, status) values (v_sharer, 'mentor', 'revoked')
      on conflict (user_id, role) do update set status = excluded.status;
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: named an account with a revoked role';
    end if;
    -- A pending application is not a mark against anyone.
    update public.role_memberships set status = 'pending' where user_id = v_sharer and role = 'mentor';
    if public.referral_inviter_preview(v_code) is distinct from 'Asha' then
      raise exception '254: a pending partner application hid the name';
    end if;

    -- No active role at all.
    update public.role_memberships set status = 'pending' where user_id = v_sharer and role = 'learner';
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: named an account with no active role';
    end if;
    update public.role_memberships set status = 'active' where user_id = v_sharer and role = 'learner';

    -- Leaving: a deletion request hides the name; a cancelled one does not.
    insert into public.deletion_requests (user_id) values (v_sharer);
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: named an account that asked to be deleted';
    end if;
    update public.deletion_requests set status = 'cancelled' where user_id = v_sharer;
    if public.referral_inviter_preview(v_code) is distinct from 'Asha' then
      raise exception '254: a cancelled deletion request still hid the name';
    end if;

    -- Names that are not a first name to show.
    update public.profiles set full_name = 'asha.verma@example.com Verma' where id = v_sharer;
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: showed an email address as a first name';
    end if;
    update public.profiles set full_name = '+91 98765 43210' where id = v_sharer;
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: showed a phone number as a first name';
    end if;
    update public.profiles set full_name = '   ' where id = v_sharer;
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: a blank name answered something';
    end if;
    update public.profiles set full_name = null where id = v_sharer;
    if public.referral_inviter_preview(v_code) is not null then
      raise exception '254: a null name answered something';
    end if;
    update public.profiles set full_name = 'Asha' || chr(160) || 'Verma' where id = v_sharer;
    if public.referral_inviter_preview(v_code) is distinct from 'Asha' then
      raise exception '254: a no-break space carried the surname into the first name';
    end if;
    update public.profiles set full_name = v_long || ' Verma' where id = v_sharer;
    v_res := public.referral_inviter_preview(v_code);
    if v_res is distinct from left(v_long, 40) then
      raise exception '254: a long first word should be cut to 40 characters, got % characters', coalesce(length(v_res), 0);
    end if;

    raise exception 'referral-254-probe-rollback';
  exception when others then
    if sqlerrm like 'referral-254-probe-rollback%' then
      raise notice '254: referral_inviter_preview ran end to end against a disposable sharer and was rolled back';
    elsif v_stage = 'arrange' then
      raise notice '254: referral_inviter_preview fixture probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '254:%' then
      -- One of the assertions above, re-raised as itself (214).
      raise;
    else
      raise exception '254: referral_inviter_preview is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  -- The rollback took. Nothing the probe built survives.
  if exists (select 1 from public.profiles p where p.id in (v_sharer, v_viewer)) then
    raise exception '254: the probe left a profile behind - the rollback did not take';
  end if;
  if exists (select 1 from public.referral_codes rc where rc.user_id in (v_sharer, v_viewer)) then
    raise exception '254: the probe left a referral code behind - the rollback did not take';
  end if;
  if (select ff.rollout from public.feature_flags ff where ff.key = 'enableReferralInviterName') <> 'none' then
    raise exception '254: the probe left the switch on - the rollback did not take';
  end if;
  if (select ff.rollout from public.feature_flags ff where ff.key = 'enableReferralDeepLinks') is distinct from v_parent_before then
    raise exception '254: the probe moved enableReferralDeepLinks - the rollback did not take';
  end if;
end $$;
