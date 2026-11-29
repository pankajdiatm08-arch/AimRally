-- ═══════════════════════════════════════════════════════════════════════
--  222 — THE POOL PATH NEVER CHECKED THE TRACK, AND IT IS THE MOAT PATH
--
--  The product's whole sentence is "a verified recent qualifier runs the
--  session". Publishing a class directly has been gated PER TRACK since
--  026 (`assert_can_publish_in`, re-declared in 129), and so has creating a
--  series (032) and adding a co-teacher (031). The DEMAND-FIRST path — the
--  inversion this business is built on — was never gated at all.
--
--      `mentor_accept_campaign`  (010) checked `verified_title is not null`
--      `confirm_campaign_session` (014) checked `is_verified_mentor(uid)`
--
--  Both mean "verified AT ALL". Neither looks at `campaigns.vertical_key`.
--  So a partner holding a BPSC credential could accept a CUET pool, confirm
--  it into a real session, and be presented to those learners under a
--  verified title earned in a different subject.
--
--  ⚠️  AND 026's OWN HEADER SAYS THIS WAS ALREADY FIXED. Verbatim, above
--      the definition of `assert_can_publish_in`:
--
--        "`confirm_campaign_session` and the session-creation path check
--         that a mentor is verified AT ALL. With credentials they must be
--         verified in the domain they are publishing into — otherwise a
--         BPSC qualifier could run a CUET session on the strength of an
--         unrelated credential, which is the exact trust claim the
--         verification gate exists to protect."
--
--      The gate was written. `confirm_campaign_session` was named as a
--      caller. It was never made one. For 196 migrations the codebase has
--      documented a protection it did not have, which is worse than an
--      undocumented gap: anybody reading 026 concludes the pool path is
--      covered and stops looking.
--
--  ── What changes, and what deliberately does not ──────────────────────
--
--  ONE added statement in each function, and nothing else. Both bodies
--  below were reproduced from the LIVE `pg_get_functiondef` against real
--  Postgres, not retyped from 010 and 014, because neither function has
--  been re-declared in 219 migrations and a divergence would be silent.
--  They were byte-identical to their original migrations; the only
--  difference in this file is the guard.
--
--  `assert_can_publish_in` is REUSED rather than re-derived. 031 says it
--  best: "'verified in this track' already has one definition and this is
--  not a second one." Re-implementing the predicate here would also lose
--  the `general` carve-out and the publishing restriction, and a second
--  copy of a trust rule drifts from the first.
--
--  ⚠️  `general` — "Anything else" (026) — IS A REAL, ENABLED VERTICAL, and
--      pools can be raised in it. It carries no credential claim, so any
--      active partner may take it. `assert_can_publish_in` already encodes
--      that; a hand-rolled `is_verified_in_domain` check would have closed
--      the open track by accident. The probe asserts the open track stays
--      open, because a guard that refuses everything passes every
--      refusal-only test.
--
--  ⚠️  THE GUARD ALSO BRINGS `PUBLISHING_RESTRICTED` (129) TO THE POOL
--      PATH, AND THAT IS INTENDED. 129's reason for putting the
--      restriction ahead of the domain checks was that "leaving the open
--      track unguarded would make the restriction trivially avoidable by
--      publishing there instead" — accepting a pool is the same escape
--      hatch. 129's promise to a restricted partner is that "classes you
--      have already sold are unaffected", and a pool at `mentor_accepted`
--      has no session and no paid seat: 010 is explicit that "no money
--      moves at this stage at all". Confirming one creates a NEW class, so
--      pausing it is what 129 already says happens, not an exception to it.
--
--  ⚠️  ORDER OF CHECKS IS PRESERVED. The guard goes AFTER the existing
--      "verified at all" refusal in both functions, so an unverified
--      partner still gets `VERIFICATION_PENDING` / `VERIFICATION_REQUIRED`
--      rather than a track error about a title they do not hold. Existing
--      callers and tests see the same code for the same situation.
--
--  ── Already-accepted pools are NOT retro-validated ────────────────────
--
--  This guard binds the TRANSITIONS. It does not inspect, rewrite,
--  re-validate or cancel any row that already exists, and this migration
--  contains no UPDATE against `campaigns`, `sessions` or
--  `mentor_credentials`.
--
--  Consequence, stated plainly rather than discovered later: a pool that
--  was accepted before this migration by a partner without a credential in
--  its track stays `mentor_accepted` and keeps its partner, but
--  `confirm_campaign_session` will now refuse to schedule it. The partner
--  is told which track they are missing and can apply for it; nothing is
--  cancelled and no money is involved, because a pool holds none.
--
--  In the QA seed that is exactly ONE row —
--  `22222222-2222-4222-8222-000000000011` ("Bank PO — group we formed
--  ourselves", track `bank_po`), accepted by a partner whose only
--  credential is `bpsc`. It already has a session in the seed, so nothing
--  re-confirms it. Production has no campaigns at all. The other accepted
--  seed pool (`...0003`, CUET) has a partner who genuinely holds `cuet`
--  and is unaffected.
--
--  No code reuses `NOT_VERIFIED_IN_DOMAIN`'s HTTP mapping incorrectly: it
--  is already `403` in `src/lib/api/codes.ts` with learner-facing copy in
--  `response.ts`, so the refusal surfaces as an explanation rather than a
--  500.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. Accepting a pool ───────────────────────────────────────────────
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

  if not public.has_role('mentor') then
    raise exception 'ROLE_NOT_HELD';
  end if;

  select verified_title into v_title from public.mentor_profiles where user_id = v_uid;
  if v_title is null then
    raise exception 'VERIFICATION_PENDING';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;

  if v_campaign.status <> 'open_to_mentors' then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  -- ⚠️  222. THE ONE ADDED LINE. Raises NOT_VERIFIED_IN_DOMAIN unless the
  --     caller holds a live credential in THIS pool's track (and
  --     PUBLISHING_RESTRICTED if their delivery record is paused).
  --     `general` is the open track and passes on an active mentor role
  --     alone — see the header.
  perform public.assert_can_publish_in(v_campaign.vertical_key);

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
  'A verified partner claims the pot. Since 222 the credential must be in the POOL''S OWN track - verified-at-all is not enough, because the title shown to those learners is a claim about this subject.';

-- ── 2. Confirming it into a real class ────────────────────────────────
--
-- The backstop, and not a formality: `campaigns.mentor_id` is set by the
-- accept RPC today, but `set_campaign_status_if` (168) can also move a
-- campaign into `mentor_accepted`, and this is the call that actually
-- creates the session learners turn up to. The check that matters most
-- belongs on the transition that produces the class.
create or replace function public.confirm_campaign_session(
  p_campaign_id uuid,
  p_scheduled_at timestamptz,
  p_duration_minutes int default 60,
  p_timezone text default 'Asia/Kolkata',
  p_mode text default 'video'
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_count    int;
  v_session  uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such campaign';
  end if;

  if v_campaign.mentor_id is null or v_campaign.mentor_id <> v_uid then
    raise exception 'FORBIDDEN: only the accepting mentor can confirm';
  end if;

  if not public.is_verified_mentor(v_uid) then
    raise exception 'VERIFICATION_REQUIRED';
  end if;

  -- ⚠️  222. THE ONE ADDED LINE. See the header: this does NOT re-validate
  --     an existing row, it refuses to CREATE a class in a track the
  --     partner is not verified in.
  perform public.assert_can_publish_in(v_campaign.vertical_key);

  if v_campaign.status <> 'mentor_accepted' then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  if exists (select 1 from public.sessions where campaign_id = p_campaign_id) then
    raise exception 'CONFLICT: this campaign already has a session';
  end if;

  select count(*) into v_count
  from public.campaign_members where campaign_id = p_campaign_id;

  if v_count < v_campaign.floor_learners then
    raise exception 'FLOOR_NOT_REACHED';
  end if;

  insert into public.sessions
    (campaign_id, mentor_id, title, vertical_key, description, price_paise,
     mode, scheduled_at, duration_minutes, timezone, floor_learners, capacity)
  values
    (p_campaign_id, v_uid, v_campaign.title, v_campaign.vertical_key,
     v_campaign.description, v_campaign.per_learner_paise,
     p_mode, p_scheduled_at, p_duration_minutes, p_timezone,
     v_campaign.floor_learners, greatest(v_count, v_campaign.floor_learners))
  returning id into v_session;

  -- Every committed learner gets a seat. Free means the seat is theirs
  -- immediately; a paid seat would wait on payment.
  insert into public.session_participants (session_id, user_id, seat_status)
  select v_session, m.user_id,
         case when v_campaign.per_learner_paise = 0 then 'confirmed' else 'reserved' end
  from public.campaign_members m
  where m.campaign_id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'session.confirmed', 'session', v_session::text,
     json_build_object('campaign_id', p_campaign_id, 'learners', v_count,
                       'price_paise', v_campaign.per_learner_paise)::jsonb);

  return json_build_object(
    'session_id', v_session,
    'learners', v_count,
    'free', v_campaign.per_learner_paise = 0
  );
end;
$$;

comment on function public.confirm_campaign_session is
  'Turns an accepted pool into a real class. Since 222 it re-checks the partner against the pool''s own track, because this is the call that creates the thing learners turn up to.';

-- ═══════════════════════════════════════════════════════════════════════
--  THE PROBE — both functions CALLED, through BOTH outcomes, rolled back.
--
--  `create function` validates plpgsql syntactically and never resolves
--  identifiers, so a function applies cleanly and can be incapable of
--  running. This repository has shipped that defect SEVEN times (164, 065,
--  117, 060, 125, 207, 211). Applying this migration proves nothing about
--  either body; calling them does.
--
--  Four cases, and the REFUSALS are the point — a probe that only drove
--  the happy path would pass with the guard deleted:
--
--    1. wrong track, accept   -> NOT_VERIFIED_IN_DOMAIN
--    2. right track, accept   -> succeeds
--    3. right track, confirm  -> succeeds, and a session exists
--    4. wrong track, confirm  -> NOT_VERIFIED_IN_DOMAIN (the grandfathered
--                                row's exact shape, arranged by moving the
--                                status directly rather than through the
--                                now-guarded RPC)
--    5. `general` track       -> accepted with NO domain credential, so the
--                                open track is proven still open
--
--  211's lesson: the fixture is built here rather than borrowed, NOTHING is
--  deleted to tidy up (a referential action fires triggers and `audit_log`
--  is append-only), and the rollback IS the cleanup. Arrange and act are
--  ONE block, because a `begin … exception … end` that finishes without
--  raising COMMITS its savepoint.
--
--  The control-flow string is lower case on purpose: `codes.test.ts` treats
--  `raise exception 'SCREAMING_SNAKE…'` as an API error code needing an
--  HTTP mapping.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_right    uuid := gen_random_uuid();
  v_wrong    uuid := gen_random_uuid();
  v_learner  uuid := gen_random_uuid();
  v_track    text;
  v_other    text;
  v_pool     uuid;
  v_pool2    uuid;
  v_general  uuid;
  v_res      json;
  v_stage    text := 'arrange';
begin
  begin
    -- ── Arrange ───────────────────────────────────────────────────────
    -- Two DIFFERENT enabled, non-general tracks. Without two there is no
    -- wrong answer to give and the probe must say so rather than pass.
    select v.key into v_track
      from public.verticals v
     where v.enabled and v.key <> 'general'
     order by v.key limit 1;
    select v.key into v_other
      from public.verticals v
     where v.enabled and v.key <> 'general' and v.key <> v_track
     order by v.key limit 1;

    if v_track is null or v_other is null then
      raise exception 'pool-222-probe-skip: fewer than two enabled tracks to tell apart';
    end if;
    if not exists (select 1 from public.verticals where key = 'general' and enabled) then
      raise exception 'pool-222-probe-skip: the general track is not enabled here';
    end if;

    insert into auth.users (id) values (v_right), (v_wrong), (v_learner);
    insert into public.profiles (id, full_name) values
      (v_right,   '222 probe - right track partner'),
      (v_wrong,   '222 probe - wrong track partner'),
      (v_learner, '222 probe - pool originator')
      on conflict (id) do nothing;

    insert into public.role_memberships (user_id, role, status) values
      (v_right,   'mentor',  'active'),
      (v_wrong,   'mentor',  'active'),
      (v_learner, 'learner', 'active')
      on conflict (user_id, role) do nothing;

    -- Both are fully verified partners. That is the whole point: the
    -- difference between them is the TRACK, not the title.
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_right, '222 probe qualifier'),
      (v_wrong, '222 probe qualifier')
      on conflict (user_id) do nothing;

    insert into public.mentor_credentials
      (user_id, domain, verified_title, evidence_class)
    values
      (v_right, v_track, '222 probe qualifier', 'document'),
      (v_wrong, v_other, '222 probe qualifier', 'document');

    -- Free pools: `per_learner_paise = 0` with `viability_paise = 0` is
    -- the shape 014's CHECK allows, and it keeps the money path entirely
    -- out of a verification probe.
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values
      (v_learner, '222 probe pool - tracked', v_track, 0, 0, 1,
       'open_to_mentors', now() + interval '30 days')
    returning id into v_pool;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values
      (v_learner, '222 probe pool - grandfathered', v_track, 0, 0, 1,
       'open_to_mentors', now() + interval '30 days')
    returning id into v_pool2;

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values
      (v_learner, '222 probe pool - open track', 'general', 0, 0, 1,
       'open_to_mentors', now() + interval '30 days')
    returning id into v_general;

    insert into public.campaign_members (campaign_id, user_id, invite_depth) values
      (v_pool, v_learner, 0), (v_pool2, v_learner, 0), (v_general, v_learner, 0);

    -- ── Act ───────────────────────────────────────────────────────────
    v_stage := 'act';

    -- 1. The refusal this migration exists for.
    perform set_config('request.jwt.claim.sub', v_wrong::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_wrong::text, 'role', 'authenticated')::text, true);

    begin
      perform public.mentor_accept_campaign(v_pool, 'an outline for a track I do not hold');
      raise exception '222: a partner verified only in % accepted a % pool', v_other, v_track;
    exception when others then
      if sqlerrm not like 'NOT_VERIFIED_IN_DOMAIN%' then raise; end if;
    end;

    if (select mentor_id from public.campaigns where id = v_pool) is not null then
      raise exception '222: the refused acceptance still wrote a partner onto the pool';
    end if;
    if (select status from public.campaigns where id = v_pool) <> 'open_to_mentors' then
      raise exception '222: the refused acceptance still moved the pool status';
    end if;

    -- 5. The open track stays open. Asserted as the WRONG-track partner,
    --    who holds no `general` credential and must still be accepted —
    --    a guard that denied everything would pass case 1 and fail here.
    v_res := public.mentor_accept_campaign(v_general, 'anything else, open track');
    if v_res->>'campaign_id' is null then
      raise exception '222: the general track refused an active partner';
    end if;

    -- 4. The grandfathered shape. Arranged by moving the status DIRECTLY,
    --    which is what a row accepted before this migration looks like,
    --    and is also the `set_campaign_status_if` path.
    update public.campaigns
       set status = 'mentor_accepted', mentor_id = v_wrong
     where id = v_pool2;

    begin
      perform public.confirm_campaign_session(
        v_pool2, now() + interval '7 days', 60, 'Asia/Kolkata', 'video');
      raise exception '222: a wrong-track partner scheduled a class from an accepted pool';
    exception when others then
      if sqlerrm not like 'NOT_VERIFIED_IN_DOMAIN%' then raise; end if;
    end;

    if exists (select 1 from public.sessions where campaign_id = v_pool2) then
      raise exception '222: the refused confirmation still created a session';
    end if;

    -- 2 and 3. The partner who does hold the track is unobstructed, both
    --    calls, end to end. Half the value of the probe is here: a guard
    --    that refuses the legitimate case is a worse outage than the bug.
    perform set_config('request.jwt.claim.sub', v_right::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_right::text, 'role', 'authenticated')::text, true);

    v_res := public.mentor_accept_campaign(v_pool, 'a real outline, in my own track');
    if (v_res->>'mentor_id')::uuid <> v_right then
      raise exception '222: the right-track partner was not recorded as the acceptor';
    end if;

    v_res := public.confirm_campaign_session(
      v_pool, now() + interval '14 days', 90, 'Asia/Kolkata', 'video');
    if (v_res->>'session_id') is null then
      raise exception '222: confirming a pool in the partner''s own track produced no session';
    end if;
    if not exists (
      select 1 from public.sessions
       where campaign_id = v_pool and mentor_id = v_right and vertical_key = v_track
    ) then
      raise exception '222: the confirmed session is not the pool''s own class';
    end if;
    -- The pool's one member became a seat, which is what confirming means.
    if (select count(*) from public.session_participants
         where session_id = (v_res->>'session_id')::uuid) <> 1 then
      raise exception '222: the pool member was not carried across as a seat';
    end if;

    raise exception 'pool-222-probe-rollback';
  exception when others then
    if sqlerrm like 'pool-222-probe-rollback%' then
      raise notice '222: the pool track gate ran end to end - refused twice, allowed three times - and was rolled back';
    elsif sqlerrm like 'pool-222-probe-skip%' then
      raise notice '222: pool track gate probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '222: pool track gate probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '222:%' then
      raise;
    else
      raise exception '222: the pool track gate is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  The rollback took. Asserted rather than assumed: the probe inserted
--  into `auth.users`, `profiles`, `mentor_credentials` and `campaigns`,
--  and if the savepoint had not unwound, three fabricated pools and two
--  fabricated credentials would be sitting in QA and production.
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if exists (select 1 from public.campaigns where title like '222 probe pool%') then
    raise exception '222: the probe did not roll back - % fabricated pools survive',
      (select count(*) from public.campaigns where title like '222 probe pool%');
  end if;
  if exists (select 1 from public.mentor_credentials where verified_title = '222 probe qualifier') then
    raise exception '222: the probe did not roll back - fabricated credentials survive';
  end if;
end $$;
