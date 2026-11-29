-- ═══════════════════════════════════════════════════════════════════════
-- 261 · THE POOL INVITE PREVIEW SAYS WHAT IT KNOWS
-- ═══════════════════════════════════════════════════════════════════════
--
-- Owner's spec A7/A9 and "<name> invited you". 223's `invite_preview` — the
-- anon-callable projection behind /invite/[token] — returns two keys,
-- `{verdict, campaignId}`, and `campaignId` only for a valid invite. Three
-- things follow, and all three cost the product:
--
--   · AN EXPIRED INVITE CANNOT OFFER THE POOL. The invite lapsed after 14
--     days; the pool very often did not. The page knows nothing to link to,
--     so the person the pool was trying to reach is sent away. 223's own
--     expired copy says "the learning pool itself is probably still open" —
--     and then cannot show it. The growth loop leaks at its last step.
--   · AN ACCEPTED INVITE READS AS FRESH. 223 folded `accepted` into `valid`,
--     so a forwarded link that somebody already used looks brand new to a
--     signed-out viewer.
--   · THE PAGE CANNOT SAY WHO INVITED. "Asha invited you" is the sentence a
--     peer invitation runs on.
--
-- ── THE NEW SHAPE: FOUR KEYS, ASSERTED AS FOUR ─────────────────────────
--
--   verdict           'valid' | 'accepted' | 'expired' | 'declined' | 'not_found'
--                     (223's set plus 'accepted')
--   campaignId        the pool, for every verdict except 'not_found'
--   poolOpen          the pool still takes joiners: status gathering_learners
--                     or open_to_mentors (exactly what accept_campaign_invite,
--                     010:269, admits) and its own expiry still ahead. False
--                     for 'not_found'.
--   inviterFirstName  the FIRST WORD of the inviter's full name, at most 40
--                     characters, or NULL — 254's rules exactly, now in one
--                     helper, `introducible_first_name` (see below)
--
-- Order of the verdict: declined, then ACCEPTED, then expired, then valid.
-- `accepted` is a fact about the token that a date does not change: a link
-- somebody already used, opened after its 14 days, is "already used", not
-- "expired" — telling the person who joined that something lapsed would be
-- wrong. (010 refuses to redeem it again either way.)
--
-- ── WHAT THIS DISCLOSES, AND WHY EACH IS DECIDED ───────────────────────
--
--   · campaignId off the valid path. 223 withheld it so "a dead token does
--     not reveal which pool it was for", noting that cost nothing because
--     the page rendered a dead end. It now costs the pool. And it reveals
--     little: pools are public reading by design — `campaigns_public_read`
--     (010) shows every live pool to anyone, by id, and
--     `campaign_summary_secure` (140) is anon-callable — because a pool's
--     visibility is what attracts a partner. The token holder got the link
--     from the inviter, for that pool.
--   · inviterFirstName REVERSES 223's "a bare token must not name who did
--     the inviting", narrowly: one word, never the id, username, surname,
--     email or phone, and NULL when the inviter has no active role, holds
--     any suspended or revoked role, has asked to be deleted, or whose first
--     word contains `@` or a digit. Unlike 254 it needs no switch: 254 ships
--     OFF because referral codes are 8 hex characters (2^32) and so
--     enumerable; an invite token is 122 random bits (223), so nobody learns
--     a name except by holding a link the inviter chose to send.
--   · Still NOT disclosed: inviter_id, invitee_id, invitee_contact (a raw
--     phone number or email), the invite id, the token, anything about other
--     members. The key COUNT is asserted below so a fifth key cannot slip in.
--
-- Grants and the anon-surface decision are unchanged in kind: anon is the
-- point (the recipient has no account). `create or replace` keeps 223's ACL,
-- and the grant lines are restated so the decision is visible here too.
-- `scripts/qa-anon-surface.mjs` carries the new reason.
--
-- `language sql`, one SELECT, a `left join` from a one-row source — 223's
-- reasoning, kept: every identifier is resolved at CREATE time, there is no
-- `returns table` to make output names ambiguous, and an unknown token still
-- yields exactly one row.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. 254's rules for "may this person be introduced by first name" ────
create or replace function public.introducible_first_name(p_user_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select left(w.first_word, 40)
    from public.profiles p
    -- A no-break space separates words too, or "Asha<NBSP>Verma" would be
    -- one "first word" and carry the surname with it (254).
    cross join lateral (
      select substring(replace(p.full_name, chr(160), ' ') from '[^[:space:]]+') as first_word
    ) w
   where p.id = p_user_id
     and w.first_word is not null
     -- An email address or a phone number is not a first name to show.
     and w.first_word !~ '[@0-9]'
     and exists (
       select 1 from public.role_memberships rm
        where rm.user_id = p_user_id and rm.status = 'active'
     )
     and not exists (
       select 1 from public.role_memberships rm
        where rm.user_id = p_user_id and rm.status in ('suspended', 'revoked')
     )
     and not exists (
       select 1 from public.deletion_requests d
        where d.user_id = p_user_id and d.status <> 'cancelled'
     );
$$;

comment on function public.introducible_first_name(uuid) is
  '261: first word of full_name (max 40 chars), or NULL if the person has no active role, any suspended/revoked role, a live deletion request, or a first word holding @ or a digit. 254''s rules for referral_inviter_preview, in one place. Internal: called by definers only.';

-- Internal. Nobody asks this about an arbitrary user id.
revoke all on function public.introducible_first_name(uuid) from public, anon, authenticated;
grant execute on function public.introducible_first_name(uuid) to service_role;

-- ── 2. The projection, widened to four keys ─────────────────────────────
create or replace function public.invite_preview(p_token text)
returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'verdict', v.verdict,
    -- The pool, for every known invite: pools are public by design (010,
    -- 140), and the token holder was sent this one.
    'campaignId', case when v.verdict <> 'not_found' then v.campaign_id end,
    'poolOpen', coalesce(v.verdict <> 'not_found' and v.pool_open, false),
    'inviterFirstName', case when v.verdict <> 'not_found'
                             then public.introducible_first_name(v.inviter_id) end
  )
  from (
    select
      case
        -- An unknown token arrives here as a NULL row from the left join.
        when i.status is null       then 'not_found'
        when i.status = 'declined'  then 'declined'
        when i.status = 'accepted'  then 'accepted'
        when i.status = 'expired'   then 'expired'
        -- The stored status lags (010 flips it only on a redeem attempt);
        -- `now()` is the authority.
        when i.expires_at <= now()  then 'expired'
        else 'valid'
      end as verdict,
      i.campaign_id,
      i.inviter_id,
      -- What accept_campaign_invite (010:269) admits, and not past its date.
      (c.status in ('gathering_learners', 'open_to_mentors') and c.expires_at > now()) as pool_open
    from (select 1) as one
    left join public.campaign_invites i on i.token = p_token
    left join public.campaigns c on c.id = i.campaign_id
  ) v;
$$;

comment on function public.invite_preview(text) is
  'Everything /invite/[token] needs, for a caller who may be signed out. Four keys only (261): verdict (valid/accepted/expired/declined/not_found), campaignId (every known invite - pools are public by design), poolOpen, inviterFirstName (first word, 254''s rules, or null). Never inviter_id, invitee_id or invitee_contact - the last is a raw phone number or email, and RLS cannot restrict columns, which is why this is a projection rather than a wider policy.';

revoke all on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · CALLABLE AND FOUR KEYS, NO FIXTURE NEEDED, SO NEVER SKIPPED
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_res  json;
  v_keys text[];
begin
  if not has_function_privilege('anon', 'public.invite_preview(text)', 'execute') then
    raise exception '261: anon cannot execute invite_preview - the recipient has no account';
  end if;
  if has_function_privilege('anon', 'public.introducible_first_name(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.introducible_first_name(uuid)', 'execute') then
    raise exception '261: introducible_first_name is callable by a client - it answers about any user id';
  end if;

  v_res := public.invite_preview('probe261nosuchtoken0000000000099');
  if v_res is null then
    raise exception '261: an unknown token must return a payload, not null';
  end if;
  select array_agg(k order by k) into v_keys from jsonb_object_keys(v_res::jsonb) k;
  if v_keys is distinct from array['campaignId', 'inviterFirstName', 'poolOpen', 'verdict'] then
    raise exception '261: the payload must be exactly campaignId, inviterFirstName, poolOpen, verdict - got %', v_keys;
  end if;
  if v_res->>'verdict' is distinct from 'not_found' or v_res->>'campaignId' is not null
     or v_res->>'inviterFirstName' is not null or (v_res->>'poolOpen')::boolean is not false then
    raise exception '261: an unknown token disclosed something - %', v_res::text;
  end if;
  if public.invite_preview(null::text)->>'verdict' <> 'not_found'
     or public.invite_preview('')->>'verdict' <> 'not_found' then
    raise exception '261: an empty or null token is not not_found';
  end if;
  if public.introducible_first_name(gen_random_uuid()) is not null then
    raise exception '261: a person who does not exist has a first name';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · EVERY VERDICT AGAINST A DISPOSABLE POOL, ROLLED BACK
--
--  Arrange and act in ONE block that always ends by raising a sentinel, so
--  the rollback IS the cleanup (211, 214, 223). `v_stage` survives the
--  abort and tells the handler which half failed. A fixture that cannot be
--  built is a NOTICE containing "SKIPPED", which the chain runner counts —
--  PROOF 1 above has already run either way.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_inviter  uuid := gen_random_uuid();
  v_vertical text;
  v_campaign uuid;
  v_shut     uuid;
  v_res      json;
  v_stage    text := 'arrange';
begin
  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'invite-261-probe-skip: no enabled vertical to hang a pool from';
    end if;

    insert into auth.users (id) values (v_inviter);
    insert into public.profiles (id, full_name) values (v_inviter, '  Asha   Verma Invite261probe ')
      on conflict (id) do update set full_name = excluded.full_name;
    insert into public.role_memberships (user_id, role, status)
      values (v_inviter, 'learner', 'active')
      on conflict (user_id, role) do update set status = excluded.status;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values
      (v_inviter, 'Invite 261 probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_campaign;
    -- A second pool, already closed: an invite to it is still a known invite.
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at, status)
    values
      (v_inviter, 'Invite 261 probe closed pool', v_vertical, 0, 0, now() + interval '30 days', 'cancelled')
    returning id into v_shut;

    insert into public.campaign_invites
      (campaign_id, token, inviter_id, invitee_contact, status, expires_at)
    values
      (v_campaign, 'probe261live00000000000000000001', v_inviter, '9876543210', 'sent', now() + interval '14 days'),
      (v_campaign, 'probe261accepted00000000000000002', v_inviter, null, 'accepted', now() - interval '1 day'),
      (v_campaign, 'probe261declined00000000000000003', v_inviter, null, 'declined', now() + interval '14 days'),
      (v_campaign, 'probe261stale00000000000000000004', v_inviter, null, 'sent', now() - interval '1 day'),
      (v_shut,     'probe261shut000000000000000000005', v_inviter, null, 'sent', now() + interval '14 days');

    -- ── Act ──────────────────────────────────────────────────────────
    v_stage := 'act';

    -- Valid: the pool, open, and the first name only.
    v_res := public.invite_preview('probe261live00000000000000000001');
    if v_res->>'verdict' <> 'valid' then raise exception '261: a live invite should be valid, got %', v_res->>'verdict'; end if;
    -- `is distinct from` / `is not true`: a NULL must fail these, not slip past.
    if (v_res->>'campaignId')::uuid is distinct from v_campaign then raise exception '261: a live invite should name its pool'; end if;
    if (v_res->>'poolOpen')::boolean is not true then raise exception '261: a live pool should read open'; end if;
    if v_res->>'inviterFirstName' is distinct from 'Asha' then
      raise exception '261: expected the first name Asha, got %', coalesce(v_res->>'inviterFirstName', '<null>');
    end if;
    if (select count(*) from jsonb_object_keys(v_res::jsonb)) <> 4 then
      raise exception '261: the payload must carry exactly four keys - %', v_res::text;
    end if;
    if v_res::jsonb ?| array['inviterId','inviter_id','inviteeId','invitee_id',
                             'inviteeContact','invitee_contact','token','id'] then
      raise exception '261: the payload leaked an identity or contact field - %', v_res::text;
    end if;
    if v_res::text like '%9876543210%' or v_res::text like '%Verma%'
       or v_res::text like '%' || v_inviter::text || '%' then
      raise exception '261: the payload leaked a contact, a surname or the inviter id - %', v_res::text;
    end if;

    -- Accepted, even past its date: "already used", not "expired".
    v_res := public.invite_preview('probe261accepted00000000000000002');
    if v_res->>'verdict' <> 'accepted' then raise exception '261: an accepted invite should say accepted, got %', v_res->>'verdict'; end if;
    if (v_res->>'campaignId')::uuid is distinct from v_campaign then raise exception '261: an accepted invite should still name its pool'; end if;

    -- Expired while the pool is open: the growth loop's last step.
    v_res := public.invite_preview('probe261stale00000000000000000004');
    if v_res->>'verdict' <> 'expired' then raise exception '261: an invite past its date should be expired, got %', v_res->>'verdict'; end if;
    if (v_res->>'campaignId')::uuid is distinct from v_campaign or (v_res->>'poolOpen')::boolean is not true then
      raise exception '261: an expired invite to an open pool must offer that pool - %', v_res::text;
    end if;

    -- Declined still names the pool, and says nothing else new.
    v_res := public.invite_preview('probe261declined00000000000000003');
    if v_res->>'verdict' <> 'declined' or (v_res->>'campaignId')::uuid is distinct from v_campaign then
      raise exception '261: a declined invite should say declined and name its pool - %', v_res::text;
    end if;

    -- A valid invite to a closed pool: known, named, not open.
    v_res := public.invite_preview('probe261shut000000000000000000005');
    if v_res->>'verdict' <> 'valid' or (v_res->>'poolOpen')::boolean is not false then
      raise exception '261: a cancelled pool must not read open - %', v_res::text;
    end if;

    -- The inviter's name is withheld whenever 254 would withhold it.
    update public.role_memberships set status = 'suspended' where user_id = v_inviter;
    if public.invite_preview('probe261live00000000000000000001')->>'inviterFirstName' is not null then
      raise exception '261: named a suspended inviter';
    end if;
    update public.role_memberships set status = 'active' where user_id = v_inviter;
    insert into public.deletion_requests (user_id) values (v_inviter);
    if public.invite_preview('probe261live00000000000000000001')->>'inviterFirstName' is not null then
      raise exception '261: named an inviter who asked to be deleted';
    end if;
    update public.deletion_requests set status = 'cancelled' where user_id = v_inviter;
    update public.profiles set full_name = 'asha@example.com Verma' where id = v_inviter;
    if public.invite_preview('probe261live00000000000000000001')->>'inviterFirstName' is not null then
      raise exception '261: showed an email address as a first name';
    end if;
    update public.profiles set full_name = 'Asha' || chr(160) || 'Verma' where id = v_inviter;
    if public.invite_preview('probe261live00000000000000000001')->>'inviterFirstName' is distinct from 'Asha' then
      raise exception '261: a no-break space carried the surname into the first name';
    end if;

    raise exception 'invite-261-probe-rollback';
  exception when others then
    if sqlerrm like 'invite-261-probe-rollback%' then
      raise notice '261: invite_preview ran end to end against a disposable pool and was rolled back';
    elsif v_stage = 'arrange' then
      raise notice '261: invite_preview fixture probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '261:%' then
      raise;
    else
      raise exception '261: invite_preview is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;

  if exists (select 1 from public.campaign_invites where token like 'probe261%') then
    raise exception '261: the probe left invite rows behind - the rollback did not take';
  end if;
  if exists (select 1 from public.profiles where id = v_inviter) then
    raise exception '261: the probe left a profile behind - the rollback did not take';
  end if;
end $$;
