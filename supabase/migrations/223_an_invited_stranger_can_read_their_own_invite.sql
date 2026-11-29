-- ═══════════════════════════════════════════════════════════════════════
--  223 — AN INVITED STRANGER CAN READ THEIR OWN INVITE
-- ═══════════════════════════════════════════════════════════════════════
--
--  ⚠️  THE MOAT'S FRONT DOOR WAS SHUT. MEASURED, NOT INFERRED.
--
--      The product's differentiator is that learners form a pool BY
--      INVITATION and then recruit a partner. `/invite/[token]` is the
--      screen that invitation lands on, and on real Postgres it could not
--      render for the person who received it:
--
--          service_role sees 4 campaign_invites row(s)
--          anon         sees 0
--
--      Over HTTP, a VALID, `sent`, unexpired seeded token rendered
--      "This invite link is not valid." — character for character the same
--      refusal as a token invented on the spot. Nobody could complete the
--      core journey. The rows were there the whole time; RLS was hiding
--      them.
--
--      `campaigns.inviteByToken` is a plain table read, and 010's only
--      read policy on the table is:
--
--          using (inviter_id = auth.uid() or invitee_id = auth.uid()
--                 or public.is_admin())
--
--      A signed-out recipient is none of those three. Worse, `invitee_id`
--      is NULL on every invite this product actually mints, so even a
--      SIGNED-IN recipient matches nothing until after they have redeemed.
--
--  ⚠️  THE REASONING FOR THE FIX IS ALREADY IN 010, APPLIED TO HALF THE
--      PROBLEM. Its comment on `accept_campaign_invite` reads:
--
--          "Security-definer because the acceptor may not be allowed to
--           read the invite row yet — the token IS their authorisation."
--
--      That is exactly right, and it was applied to REDEMPTION only. The
--      page rendered BEFORE redemption — the one that has to convince
--      somebody to join at all — never got the same treatment. This
--      migration gives the READ what 010 gave the write.
--
--  ── WHY A PROJECTION AND NOT A WIDER POLICY ───────────────────────────
--
--  012's lesson verbatim: **RLS is row-level and cannot restrict
--  columns.** `profiles_self_read` hides profiles from the public, and
--  widening it to serve the public mentor page would have exposed email
--  and phone, so `get_public_mentor` returns an explicit narrow
--  projection instead. The same hazard is sharper here, because a
--  `campaign_invites` row carries `invitee_contact` — a RAW PHONE NUMBER
--  OR EMAIL for somebody not yet on the platform. A policy permissive
--  enough to let a token-holder read their row would hand them that
--  column too.
--
--  ⚠️  SO THE PAYLOAD IS TWO KEYS, AND THE PROBE ASSERTS IT IS EXACTLY
--      TWO. What is deliberately NOT returned, because this is reachable
--      by anybody holding a URL:
--
--        · `inviter_id`, `invitee_id` — a bare token must not name who
--          else was invited, nor who did the inviting.
--        · `invitee_contact` — the phone number or email above.
--        · `id` — the invite's own primary key. The page does not need it,
--          and `notification_log` keys off it.
--        · the token, in any echoed form.
--        · anything about other pool members. The member COUNT reaches
--          this page through `campaign_summary_secure`, which is already
--          anon-readable and already privacy-safe by design (Feature 16);
--          this function adds nothing to it.
--
--      A key-count assertion rather than a list of absences, because the
--      failure to defend against is a FUTURE widening — somebody adding
--      `inviter_id` "just for the greeting" — and only counting catches
--      that.
--
--  ── WHAT IT DOES DISCLOSE, ON PURPOSE ─────────────────────────────────
--
--  `verdict` distinguishes `expired` and `declined` from `not_found`, so
--  the three refusals the page already writes stay distinguishable. That
--  is a DECIDED disclosure, not a leak that fell out of the code:
--
--    · "This invite link has expired. Invite links last 14 days. Ask
--      whoever sent it for a fresh one — the learning pool itself is
--      probably still open." is actionable and sends the reader back to
--      the inviter. Collapsing it into "not valid" sends them to
--      /discover and loses the pool.
--    · What it reveals is whether a token YOU ALREADY HOLD ever existed.
--      Anyone holding one got it from the inviter.
--
--  `campaign_id` is returned ONLY on the `valid` path. An expired or
--  declined token therefore does not reveal WHICH pool it was for — that
--  costs nothing, because the page renders a dead end in both cases and
--  never reads the id.
--
--  ── ENUMERATION: ACCEPTED, WITH THE REASONING STATED ──────────────────
--
--  An anon-executable function keyed on a token is an oracle, and
--  `phoneSignIn` sets the precedent of naming such a trade rather than
--  leaving it unexamined.
--
--  A token is `randomUUID()` with the dashes stripped — 122 bits of
--  randomness in a 32-character hex string, `unique` on the table. There
--  is no sequence, no timestamp and no user-derived material in it, so
--  guessing one is not a rate-limiting problem; it is infeasible by
--  construction. A caller who already has a token learns only about the
--  token they have.
--
--  So this is NOT rate-limited, deliberately. Adding a limiter here would
--  throttle the legitimate case — one recipient opening one link, often
--  twice because they came back to it — while doing nothing measurable
--  about a search space of 2^122. The guard is the token's entropy, and
--  it is the token's entropy that must not be weakened: anything that
--  ever makes these shorter, sequential or derived has to revisit this
--  decision.
--
--  ── WHY `language sql` ────────────────────────────────────────────────
--
--  214's header, and it is the strongest reason available here. `create
--  function` validates plpgsql SYNTACTICALLY and never resolves
--  identifiers — the family shipped SEVEN times (164, 065, 117, 060, 125,
--  207, 211). That does NOT apply to `language sql`: the body is parsed
--  and every identifier resolved at CREATE time, so the mistake cannot
--  survive the migration.
--
--  It also sidesteps two specific traps at once:
--
--    · no `returns table`, so there are no output parameter names and the
--      `42702` ambiguity of 065/060/117 is structurally impossible;
--    · no early `return`, which is what left half of 117's body
--      uncompiled. 214 calls that out as "NOT style". A single SELECT has
--      no branches to leave cold.
--
--  ⚠️  THE ZERO-ROW CASE IS A `left join` FROM A ONE-ROW SOURCE, AND THAT
--      IS THE WHOLE TRICK. `select … from campaign_invites where token =
--      $1` returns NO ROWS for an unknown token, and a set-returning SQL
--      body with no rows returns NULL rather than a payload — so the
--      caller could not tell "no such invite" from "the function is
--      broken". Joining the table ONTO `(select 1)` always yields exactly
--      one row (`token` is UNIQUE, so at most one match), and the unknown
--      case arrives as NULL columns the CASE below reads as `not_found`.
--
--  Anon REACHABILITY is asserted two ways and neither is assumed: the
--  probe below checks `has_function_privilege('anon', …)`, and
--  `src/lib/db/pglite/invitePreviewForAnon.test.ts` calls this function
--  AS `anon` against real Postgres and proves the count goes 0 → 1. That
--  test is the only possible evidence for this change — the function
--  sweep runs unauthenticated as a LIMITATION, whereas here being
--  unauthenticated IS the feature, so the sweep cannot distinguish a
--  working projection from a broken one.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.invite_preview(p_token text)
returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'verdict', v.verdict,
    -- Only when the invite can actually admit somebody. A dead token does
    -- not name the pool it belonged to.
    'campaignId', case when v.verdict = 'valid' then v.campaign_id end
  )
  from (
    select
      case
        -- An unknown token arrives here as a NULL row from the left join.
        when i.status is null      then 'not_found'
        when i.status = 'declined' then 'declined'
        when i.status = 'expired'  then 'expired'
        -- The stored status lags: 010 only flips it to 'expired' when
        -- somebody tries to redeem. `now()` is the authority, exactly as
        -- the page's own `expiresAt <= new Date()` check was.
        when i.expires_at <= now() then 'expired'
        -- 'sent' and 'accepted' both render. `accepted` is deliberately
        -- live: 010's `accept_campaign_invite` does not refuse an already
        -- accepted token, and the page has to keep working for the person
        -- who opens their own link a second time.
        else 'valid'
      end as verdict,
      i.campaign_id
    from (select 1) as one
    left join public.campaign_invites i on i.token = p_token
  ) v;
$$;

comment on function public.invite_preview(text) is
  'Everything /invite/[token] needs to render, for a caller who may be signed out. Two keys only: a verdict and, on the valid path alone, the campaign id. Deliberately omits inviter_id, invitee_id and invitee_contact - the last is a raw phone number or email, and RLS cannot restrict columns, which is why this is a projection rather than a wider policy.';

-- ═══════════════════════════════════════════════════════════════════════
--  GRANTS
--
--  `anon` is the POINT, not an oversight. The recipient of an invite
--  normally has no account yet — that is the whole mechanic. Listed
--  explicitly for the reason 206 keeps a Tier 3 list: "we never looked"
--  and "we looked and it is fine" are indistinguishable from the grant
--  table.
-- ═══════════════════════════════════════════════════════════════════════
revoke all on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. APPLYING IS NOT RUNNING.
--
--  Arrange and act are ONE block: a `begin … exception … end` that
--  finishes WITHOUT raising COMMITS its savepoint, which 214 shipped
--  first and which left its fixture behind while its assertions rolled
--  back. `v_stage` tells the handler which half failed, because a plpgsql
--  variable is not transactional and survives the abort.
--
--  211's lesson: the fixture is disposable and built here, NOTHING is
--  deleted to tidy up, and the rollback IS the cleanup. The sentinel is
--  lower case because `codes.test.ts` treats `raise exception
--  'SCREAMING_SNAKE…'` as an API code needing an HTTP mapping.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_inviter  uuid := gen_random_uuid();
  v_vertical text;
  v_campaign uuid;
  v_res      json;
  v_keys     int;
  v_stage    text := 'arrange';
begin
  begin
    -- ── Arrange ──────────────────────────────────────────────────────
    select v.key into v_vertical from public.verticals v where v.enabled order by v.key limit 1;
    if v_vertical is null then
      raise exception 'invite-223-probe-skip: no enabled vertical to hang a pool from';
    end if;

    insert into auth.users (id) values (v_inviter);
    insert into public.profiles (id, full_name) values (v_inviter, 'Invite 223 probe inviter')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status)
      values (v_inviter, 'learner', 'active') on conflict (user_id, role) do nothing;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise, expires_at)
    values
      (v_inviter, 'Invite 223 probe pool', v_vertical, 0, 0, now() + interval '30 days')
    returning id into v_campaign;

    -- Four invites, one per branch of the CASE. `invitee_contact` is set
    -- on the live one ON PURPOSE: the key-count assertion below is what
    -- proves this phone number does not reach the payload.
    insert into public.campaign_invites
      (campaign_id, token, inviter_id, invitee_contact, status, expires_at)
    values
      (v_campaign, 'probe223live00000000000000000001', v_inviter,
       '9876543210', 'sent', now() + interval '14 days'),
      (v_campaign, 'probe223accepted00000000000000002', v_inviter,
       null, 'accepted', now() + interval '14 days'),
      (v_campaign, 'probe223declined00000000000000003', v_inviter,
       null, 'declined', now() + interval '14 days'),
      -- Still `sent`, but past its date. This is the branch that proves
      -- `now()` is the authority rather than the stored status.
      (v_campaign, 'probe223stale00000000000000000004', v_inviter,
       null, 'sent', now() - interval '1 day');

    -- ── Act ──────────────────────────────────────────────────────────
    v_stage := 'act';

    -- ⚠️  THE GRANT, ASSERTED RATHER THAN ASSUMED. A projection that is
    --     correct and unreachable by `anon` fixes nothing, and this is the
    --     one property the whole migration exists for.
    if not has_function_privilege('anon', 'public.invite_preview(text)', 'execute') then
      raise exception '223: anon cannot execute invite_preview - the grant is the entire point';
    end if;

    -- A live token projects the pool.
    v_res := public.invite_preview('probe223live00000000000000000001');
    if v_res->>'verdict' <> 'valid' then
      raise exception '223: a live invite should be valid, got %', v_res->>'verdict';
    end if;
    if (v_res->>'campaignId')::uuid <> v_campaign then
      raise exception '223: a live invite should name its pool, got %', coalesce(v_res->>'campaignId', '<null>');
    end if;

    -- ⚠️  NO PII, AND NO ROOM FOR ANY. Exactly two keys. A future widening
    --     that adds `inviter_id` "just for the greeting" fails here.
    select count(*) into v_keys from jsonb_object_keys(v_res::jsonb);
    if v_keys <> 2 then
      raise exception '223: the payload must carry exactly two keys, found % - %', v_keys, v_res::text;
    end if;
    if v_res::jsonb ?| array['inviterId','inviter_id','inviteeId','invitee_id',
                             'inviteeContact','invitee_contact','token','id'] then
      raise exception '223: the payload leaked an identity or contact field - %', v_res::text;
    end if;
    -- The phone number arranged above reaches no part of the output.
    if v_res::text like '%9876543210%' then
      raise exception '223: the payload leaked invitee_contact';
    end if;

    -- An already-accepted token still renders. 010 does not refuse one, so
    -- neither may this.
    v_res := public.invite_preview('probe223accepted00000000000000002');
    if v_res->>'verdict' <> 'valid' then
      raise exception '223: an accepted invite should still render, got %', v_res->>'verdict';
    end if;

    -- Declined.
    v_res := public.invite_preview('probe223declined00000000000000003');
    if v_res->>'verdict' <> 'declined' then
      raise exception '223: a declined invite should say so, got %', v_res->>'verdict';
    end if;
    if v_res->>'campaignId' is not null then
      raise exception '223: a declined invite must not name its pool';
    end if;

    -- Past its date while still `sent` — `now()` wins.
    v_res := public.invite_preview('probe223stale00000000000000000004');
    if v_res->>'verdict' <> 'expired' then
      raise exception '223: an invite past expires_at should be expired, got %', v_res->>'verdict';
    end if;
    if v_res->>'campaignId' is not null then
      raise exception '223: an expired invite must not name its pool';
    end if;

    -- ⚠️  THE ZERO-ROW CASE. Without the `left join` from `(select 1)` this
    --     returns NULL and the caller cannot tell "no such invite" from "the
    --     function is broken".
    v_res := public.invite_preview('probe223nosuchtoken0000000000099');
    if v_res is null then
      raise exception '223: an unknown token must return a payload, not null';
    end if;
    if v_res->>'verdict' <> 'not_found' then
      raise exception '223: an unknown token should be not_found, got %', v_res->>'verdict';
    end if;
    if v_res->>'campaignId' is not null then
      raise exception '223: an unknown token must not name a pool';
    end if;

    -- Empty and NULL arguments. The function is not STRICT, so the body
    -- runs and must answer rather than disappear.
    v_res := public.invite_preview('');
    if v_res->>'verdict' <> 'not_found' then
      raise exception '223: an empty token should be not_found, got %', v_res->>'verdict';
    end if;
    v_res := public.invite_preview(null::text);
    if v_res->>'verdict' <> 'not_found' then
      raise exception '223: a null token should be not_found, got %', v_res->>'verdict';
    end if;

    raise exception 'invite-223-probe-rollback';
  exception when others then
    if sqlerrm like 'invite-223-probe-rollback%' then
      raise notice '223: invite_preview ran end to end and was rolled back';
    elsif v_stage = 'arrange' then
      -- A database where the fixture cannot be built must not report a
      -- working function as broken. Said out loud rather than passing
      -- silently.
      raise notice '223: invite_preview probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '223:%' then
      -- One of the assertions above, re-raised as itself. 214 learned that
      -- wrapping it in "is not callable" prints the wrong failure and sends
      -- the next reader looking at grants.
      raise;
    else
      raise exception '223: invite_preview is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  The rollback took. Nothing the probe inserted survives.
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if exists (select 1 from public.campaign_invites where token like 'probe223%') then
    raise exception '223: the probe left invite rows behind - the rollback did not take';
  end if;
  if exists (select 1 from public.campaigns where title = 'Invite 223 probe pool') then
    raise exception '223: the probe left a pool behind - the rollback did not take';
  end if;
end $$;
