-- ═══════════════════════════════════════════════════════════════════════
--  265 — A POOL'S PARTNER IS CHOSEN BY THE PERSON WHO STARTED IT, AND EVERY
--        MOVE A POOL MAKES GOES THROUGH A DOOR BUILT FOR IT
-- ═══════════════════════════════════════════════════════════════════════
--
--  The owner's scenario: "a class or campaign need not be created by a
--  learning partner — anyone can create; a partner can join, get invited
--  and join, or request to take it, and the creator decides the partner;
--  and how is the partner paid when the creator is someone else."
--
--  Tracing that end to end found nine defects. Each is cited against the
--  code it lives in and fixed below; the feature itself ships OFF.
--
--  ── DEFECTS ────────────────────────────────────────────────────────────
--
--  1. `set_campaign_status_if` (168:122-148) is SECURITY DEFINER, checks
--     nothing about its caller, and is granted to `authenticated`
--     (168:147-148). Any signed-in person could move any open pool to
--     `mentor_accepted` with no partner — stuck for ever, because
--     `confirm_campaign_session` needs a partner and nothing expires an
--     accepted pool (168:76-77) — or expire or cancel anybody's pool.
--
--     The grant CANNOT simply be revoked: its only application caller is
--     `openToMentorsIfViable` (src/lib/campaigns/service.ts:79), which runs
--     through `store()`, the REQUEST client, from `createCampaign` and
--     `acceptInvite`. Revoking `authenticated` would break creating a pool
--     and joining one by invite. The sweep is the other caller and runs as
--     the service role (service.ts:320, 344).
--
--     So the body now checks who is asking. With no `auth.uid()` (the
--     service role — the sweep) every legal move is allowed as before. A
--     signed-in caller may make exactly ONE move — `gathering_learners ->
--     open_to_mentors` — only on a pool they are in, and only when the pool
--     really is viable by its own server-side count. Anything else is
--     FORBIDDEN. 168's revoke from `public, anon` is re-asserted.
--
--     ⚠️  THE SAME HOLE HAD A SECOND DOOR. `campaigns_owner_update` (010:173)
--        lets the originator and the accepted partner UPDATE every column of
--        their pool, and Supabase grants UPDATE on public tables to
--        `authenticated`. So an originator could PATCH `status` and
--        `mentor_id` straight onto the row — naming any partner, verified or
--        not, past every check below. This is 256's defect on `sessions`,
--        on `campaigns`, closed the same way: a trigger that refuses a
--        client write to the state, money and identity columns. The app
--        writes none of them directly (measured: `campaigns.create` inserts
--        `gathering_learners`; `campaignsRepo.setStatus` has no caller).
--
--  2. `mentor_accept_campaign` (222:103-160) let a person who is IN the pool
--     — its creator holding a partner role too — accept it, teaching a class
--     they are also a paying seat in. The advisory flow has refused this
--     since 052:225-227. Refused now with `OWN_POOL`.
--
--  3. A pool `open_to_mentors` never expired: `listExpiringBefore`
--     (src/lib/db/repositories/campaigns.ts:707-714) selects only
--     `gathering_learners`, and `mentor_accept_campaign` never compares
--     `expires_at`. Accepting past the deadline is refused here
--     (`POOL_DEADLINE_PASSED`); the sweep and the listing are fixed in the
--     same change (TypeScript). Nobody is charged by an expiry: no order
--     exists before a class does.
--
--  4. `mentor_withdraw` (030:366-373) writes `mentor_accepted ->
--     open_to_mentors`, which 168's trigger forbids (168:76-77). On real
--     Postgres a partner withdrawing from a pool class raised CONFLICT and
--     rolled back the cancellation AND the refunds; the mock wrote the
--     status directly (src/lib/db/mock/rpc.ts, `mentorWithdraw`), so
--     `community.test.ts` passed on the mock only. The trigger now allows
--     exactly that move when it IS the withdrawal — inside the transaction
--     that withdrew the pool's class (`withdrawn_at = now()`), with no
--     partner left on the pool and no other live class.
--
--     Two follow-ons the fix needs, or "the pool survives" means nothing:
--       · the reopened pool gets at least 14 days from now — under defect 3
--         an old deadline would otherwise expire it on the next sweep;
--       · `confirm_campaign_session` ignores a class that was WITHDRAWN when
--         asking "does this pool already have a class?", or a reopened pool
--         could be accepted again and never scheduled.
--
--  5. Pool members' seats are inserted `reserved` (222:237-241) and 188's
--     trigger stamps every reserved seat with a 15-minute hold
--     (188:102-103, 153-180). 190 then stops counting a lapsed hold
--     (190:30-45), so a member's place went to any stranger 15 minutes after
--     the partner confirmed. Members now get a MEMBERS' window —
--     `reservation_settings.pool_member_window_hours`, default 48 — stamped
--     by the confirmation itself; during it the class is full to everyone
--     else. And a client can no longer choose its own hold: 247's insert
--     policy never constrained `reserved_until`, and 188 kept any explicit
--     deadline, so a learner could PATCH a seat held until 2099.
--
--  6. A replacement partner (132:279-284) changes `sessions.mentor_id`, but
--     `payment_orders.mentor_id` stays the original partner, and release
--     pays the ORDER's partner (040:148-167, 127:470-484). The original
--     would have been paid for the replacement's teaching. A trigger on the
--     handover re-points every order that has released nothing (created,
--     attempted or held, with no payout row), audited; released money and
--     orders with any payout are left exactly as they are. The pool's own
--     `mentor_id` follows too, so the pool page names who teaches.
--
--  7. `campaigns.origin` (014:41-46) was never written. The app now sends
--     it from the creator's active role, and this migration refuses
--     `origin = 'mentor'` from anybody who does not hold an active partner
--     role — so the label can be trusted.
--
--  8. (TypeScript only.) `general` pools: the page required a credential in
--     that exact track (src/app/campaigns/[id]/page.tsx:137-149) while the
--     database lets any verified partner take a `general` pool (129:274-282;
--     222:123-126). The page now asks the database (`pool_partner_view`).
--
--  9. The partner's outline — written "milestone by milestone" at accept —
--     was dropped when the pool became a class (222:225-233 copies the
--     pool's description only). It is carried into the class description,
--     which the class page already renders.
--
--  ── THE FEATURE, BEHIND `enablePoolPartnerChoice`, SHIPPED OFF ─────────
--
--  A verified partner OFFERS to teach an open pool (their plan, at least 10
--  characters — not a price: the members' locked price stands). The
--  creator may INVITE a named partner by username. The creator CHOOSES one
--  offer; choosing performs the same transition as accepting, with the same
--  checks, under the same row lock. Other offers close. While the flag is
--  on, a direct accept is refused (`CREATOR_CHOOSES_PARTNER`).
--
--  ⚠️  READ FOR THE WHOLE PLATFORM, NOT PER VIEWER — 241's model. A pool has
--     two sides: if the creator's audience said "choose" while the
--     partner's said "first come", a pool could be claimed past its
--     creator. So the mode is `rollout = 'all'` (which is what derives
--     `enabled`), the audiences are an explicit `false` because they do not
--     apply, and `listed` is OFF: a list names people, and a pool's rule is
--     not a person's.
--
--  ── MONEY (answered, unchanged) ────────────────────────────────────────
--
--  The payee of a pool class is `sessions.mentor_id` — the accepting or
--  chosen partner — copied onto each order at checkout (190:144-150) and
--  re-pointed by defect 6's fix if the class changes hands. The creator is
--  a member like any other: they pay for their seat and receive nothing.
--  Nobody is charged before a class exists, so a pool nobody takes costs
--  nobody anything.
--
--  ── REDEFINED HERE, AND WHERE EACH BODY WAS COPIED FROM ────────────────
--
--    enforce_campaign_status_transition   168 (only definition)
--    set_campaign_status_if               168 (only definition)
--    mentor_accept_campaign               222 (latest; 010 before it)
--    confirm_campaign_session             222 (latest; 014 before it)
--    mentor_withdraw                      030 (only definition)
--    stamp_reservation_deadline           188 (only definition) — and it
--                                         stops being SECURITY DEFINER,
--                                         because it now reads
--                                         `current_user` (256's rule)
-- ═══════════════════════════════════════════════════════════════════════


-- ── 1. The members' payment window, and the flag ───────────────────────

alter table public.reservation_settings
  add column if not exists pool_member_window_hours int not null default 48
    check (pool_member_window_hours between 1 and 336);

comment on column public.reservation_settings.pool_member_window_hours is
  '265: hours a pool member''s seat is kept for them alone after the partner confirms the class. Default 48. A checkout hold is still hold_minutes.';

do $$
declare
  v_inserted int;
  v_flag     record;
begin
  insert into public.feature_flags (
    key, enabled, rollout, description, label, category, risk_level, lifecycle,
    learner_enabled, mentor_enabled, anonymous_enabled, is_guardrail, is_connected
  ) values (
    'enablePoolPartnerChoice', false, 'none',
    'The person who started a learning pool chooses who teaches it. Verified partners offer to teach an open pool with their plan, the creator can invite a partner by username, and the creator picks one offer - which locks the price exactly as accepting does. Off, the first verified partner to accept takes the pool, as before. Read for the whole platform, because a pool has two sides: the audience switches do not apply.',
    'The pool''s creator chooses its partner', 'learning', 'medium', 'beta',
    false, false, false, false, true
  )
  on conflict (key) do nothing;
  get diagnostics v_inserted = row_count;

  -- 125: `enabled` is derived from `rollout` by a trigger. Asserted, because
  -- 177 shipped a flag ON while its comment said off.
  if v_inserted > 0 then
    select rollout, enabled into v_flag
      from public.feature_flags where key = 'enablePoolPartnerChoice';
    if v_flag.rollout <> 'none' or v_flag.enabled then
      raise exception '265: enablePoolPartnerChoice must ship off, found rollout % enabled %',
        v_flag.rollout, v_flag.enabled;
    end if;
  end if;
end $$;


-- ── 2. Helpers ─────────────────────────────────────────────────────────

/** Is "the creator chooses" the rule for pools, platform-wide? */
create or replace function public.pool_partner_choice_on()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.feature_flags f
     where f.key = 'enablePoolPartnerChoice'
       and f.rollout = 'all' and f.enabled
       and (f.parent_key is null or exists (
             select 1 from public.feature_flags p
              where p.key = f.parent_key and p.rollout = 'all' and p.enabled))
  );
$$;

comment on function public.pool_partner_choice_on() is
  '265: true when a pool''s creator chooses its partner. Platform-wide (rollout = all), never per viewer, because a pool has two sides.';

/**
 * Why `p_user_id` may not teach a pool in `p_domain`, or null if they may.
 *
 * ⚠️  THE SAME ORDER AND THE SAME PREDICATES AS THE ACCEPT PATH, FOR A USER
 *     WHO IS NOT THE CALLER. `mentor_accept_campaign` checks the partner
 *     role, then a verified title, then `assert_can_publish_in` — which
 *     reads `auth.uid()`, and the creator choosing an offer is not the
 *     partner being chosen. The probe below pins this to
 *     `assert_can_publish_in` for both outcomes and for `general`, so the
 *     two cannot drift without the migration chain failing.
 */
create or replace function public.pool_partner_refusal(p_user_id uuid, p_domain text)
returns text
language sql stable security definer set search_path = public
as $$
  select case
    when p_user_id is null then 'UNAUTHENTICATED'
    when not exists (select 1 from public.role_memberships r
                      where r.user_id = p_user_id and r.role = 'mentor' and r.status = 'active')
      then 'ROLE_NOT_HELD'
    when not exists (select 1 from public.mentor_profiles m
                      where m.user_id = p_user_id and m.verified_title is not null)
      then 'VERIFICATION_PENDING'
    when exists (select 1 from public.mentor_publishing_restrictions x
                  where x.user_id = p_user_id and x.lifted_at is null)
      then 'PUBLISHING_RESTRICTED'
    when p_domain = 'general' then null
    when not public.is_verified_in_domain(p_user_id, p_domain) then 'NOT_VERIFIED_IN_DOMAIN'
    else null
  end;
$$;

comment on function public.pool_partner_refusal(uuid, text) is
  '265: the accept path''s eligibility rule, for a named user: role, verified title, publishing restriction, then the track (general is open). Null means eligible.';

/**
 * Is this `mentor_accepted -> open_to_mentors` move the withdrawal path?
 *
 * `withdrawn_at = now()` ties it to THIS transaction: `mentor_withdraw` sets
 * the class's `withdrawn_at` and reopens the pool in one call, and `now()`
 * is the transaction's start. A later, separate attempt to reopen an
 * accepted pool — by the service role or a repair script — does not match.
 */
create or replace function public.campaign_reopen_is_a_withdrawal(p_campaign_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
           select 1 from public.sessions s
            where s.campaign_id = p_campaign_id
              and s.status = 'cancelled'
              and s.withdrawn_at = now())
     and not exists (
           select 1 from public.sessions s
            where s.campaign_id = p_campaign_id
              and s.status <> 'cancelled');
$$;


-- ── 3. A client never writes a pool's state, money or identity ─────────
--
-- 256's pattern, on `campaigns`. `is_direct_client_write()` (256) is true
-- only for `authenticated`/`anon`; inside a SECURITY DEFINER function
-- `current_user` is the owner, so every RPC below passes.

create or replace function public.campaign_protected_columns()
returns text[]
language sql immutable
set search_path = public
as $$
  select array[
    'status', 'mentor_id', 'mentor_outline',
    'origin', 'originator_id',
    'per_learner_paise', 'viability_paise', 'floor_learners',
    'vertical_key', 'expires_at', 'visibility'
  ]::text[];
$$;

create or replace function public.campaign_protected_changes(p_old jsonb, p_new jsonb)
returns text[]
language sql immutable
set search_path = public
as $$
  select coalesce(array_agg(c order by c), '{}'::text[])
    from unnest(public.campaign_protected_columns()) as c
   where (p_old -> c) is distinct from (p_new -> c);
$$;

-- A new pool from a client is a request still gathering, with nobody named
-- to teach it and the default public visibility (148).
create or replace function public.campaign_insert_protected(p_new jsonb)
returns text[]
language sql immutable
set search_path = public
as $$
  select coalesce(array_agg(x.c order by x.c), '{}'::text[])
    from (
      select 'status'::text as c
       where coalesce(p_new ->> 'status', 'gathering_learners') <> 'gathering_learners'
      union all
      select 'mentor_id' where coalesce(jsonb_typeof(p_new -> 'mentor_id'), 'null') <> 'null'
      union all
      select 'mentor_outline' where coalesce(jsonb_typeof(p_new -> 'mentor_outline'), 'null') <> 'null'
      union all
      select 'visibility' where coalesce(p_new ->> 'visibility', 'public') <> 'public'
    ) as x;
$$;

-- ⚠️  NOT SECURITY DEFINER: it reads `current_user` through
--     `is_direct_client_write()`. As a definer it would always see its owner.
create or replace function public.refuse_direct_campaign_state_writes()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_cols text[];
begin
  if not public.is_direct_client_write() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_cols := public.campaign_insert_protected(to_jsonb(new));
    -- 7. The label is a claim: "started by a partner" needs a partner.
    if new.origin = 'mentor' and not public.has_role('mentor') then
      v_cols := array_append(v_cols, 'origin');
    end if;
  else
    v_cols := public.campaign_protected_changes(to_jsonb(old), to_jsonb(new));
  end if;

  if coalesce(array_length(v_cols, 1), 0) > 0 then
    raise exception 'CAMPAIGN_FIELD_PROTECTED: % can only be changed through the pool''s own actions, not by writing the row',
      array_to_string(v_cols, ', ');
  end if;

  return new;
end;
$$;

-- `trg_a_…` so it fires before every other BEFORE trigger on campaigns
-- (Postgres fires them by name), and the refusal names the real reason.
drop trigger if exists trg_a_campaign_state_is_rpc_only on public.campaigns;
create trigger trg_a_campaign_state_is_rpc_only
  before insert or update on public.campaigns
  for each row execute function public.refuse_direct_campaign_state_writes();


-- ── 4. The transition table: the withdrawal reopen is legal (defect 4) ──
-- 168's body, verbatim, with ONE added branch under `mentor_accepted`.
create or replace function public.enforce_campaign_status_transition()
returns trigger
language plpgsql
as $$
declare
  v_legal boolean;
begin
  if new.status = old.status then
    return new;
  end if;

  v_legal := case old.status
    -- Gathering learners: can open, or end.
    when 'gathering_learners' then
      new.status in ('open_to_mentors', 'expired', 'cancelled')

    /**
     * Open to mentors: a mentor claims it, or it ends — and it may fall BACK
     * to gathering if a member leaves and the pot drops below its floor.
     */
    when 'open_to_mentors' then
      new.status in ('mentor_accepted', 'gathering_learners', 'expired', 'cancelled')

    /**
     * ⚠️  ACCEPTED IS NEARLY TERMINAL. Only a cancellation follows, and it
     *     does NOT expire.
     *
     *     265: AND THE ONE REOPENING 030 ALWAYS PROMISED. A partner who
     *     withdraws before delivering anything hands the pool back to the
     *     partner feed with its members intact (030:310-312). That move is
     *     legal only inside the transaction that withdrew the pool's class,
     *     with nobody left named as its partner.
     */
    when 'mentor_accepted' then
      new.status = 'cancelled'
      or (new.status = 'open_to_mentors'
          and new.mentor_id is null
          and public.campaign_reopen_is_a_withdrawal(old.id))

    -- Terminal.
    when 'expired' then false
    when 'cancelled' then false
    else false
  end;

  if not v_legal then
    raise exception
      'CONFLICT: a campaign cannot move from % to %', old.status, new.status
      using hint = 'Re-read the campaign and decide again; another request changed it first.';
  end if;

  return new;
end;
$$;


-- ── 5. set_campaign_status_if: the caller is checked (defect 1) ────────
-- 168's body, with the caller check and the viability re-check added.
create or replace function public.set_campaign_status_if(
  p_campaign_id uuid,
  p_expected_from text,
  p_to text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_count    int;
begin
  select * into v_campaign
    from public.campaigns
   where id = p_campaign_id
     for update;

  if not found then raise exception 'NOT_FOUND: no such campaign'; end if;

  /**
   * ⚠️  265. A SIGNED-IN CALLER MAKES ONE MOVE, AND ONLY ON THEIR OWN POOL.
   *
   *     The service role (the sweep) has no `auth.uid()` and keeps every
   *     legal move — 209's `v_uid is not null and …` shape, so no backend
   *     path breaks. A request-scoped caller is the app opening a pool that
   *     reached its floor: that is the only move it ever asks for.
   */
  if v_uid is not null then
    if not (p_expected_from = 'gathering_learners' and p_to = 'open_to_mentors') then
      raise exception 'FORBIDDEN: a pool''s status changes only through its own actions';
    end if;
    if not (v_campaign.originator_id = v_uid or exists (
              select 1 from public.campaign_members m
               where m.campaign_id = p_campaign_id and m.user_id = v_uid)) then
      raise exception 'FORBIDDEN: only someone in this pool can open it to partners';
    end if;
  end if;

  if v_campaign.status <> p_expected_from then return v_campaign.status; end if;

  -- The move is DERIVED, so a signed-in caller cannot assert it: the pool
  -- must actually be viable now (140's rule), and inside its deadline. Not
  -- viable reads exactly like a lost race — nothing moves.
  if v_uid is not null then
    select count(*) into v_count
      from public.campaign_members where campaign_id = p_campaign_id;
    if v_count < v_campaign.floor_learners
       or (v_campaign.per_learner_paise > 0
           and v_count::bigint * v_campaign.per_learner_paise < v_campaign.viability_paise)
       or v_campaign.expires_at <= now() then
      return v_campaign.status;
    end if;
  end if;

  update public.campaigns set status = p_to where id = p_campaign_id;
  return p_to;
end;
$$;

comment on function public.set_campaign_status_if(uuid, text, text) is
  'Compare-and-set on campaign status, under a row lock (168). Since 265 a signed-in caller may only open a viable pool they are in (gathering -> open); every other move is the service role''s.';

-- `authenticated` STAYS, and on purpose: `openToMentorsIfViable`
-- (src/lib/campaigns/service.ts:79) calls this through the request client.
revoke all on function public.set_campaign_status_if(uuid, text, text) from public, anon;
grant execute on function public.set_campaign_status_if(uuid, text, text) to authenticated, service_role;


-- ── 6. Accepting a pool (defects 2 and 3, and the flag) ────────────────
-- 222's body, verbatim, with three added refusals.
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
  'A verified partner claims the pot. 222: in the pool''s own track. 265: not past the deadline, not a pool the partner is in, and not while the creator chooses (enablePoolPartnerChoice).';


-- ── 7. Confirming a pool into a class (defects 4, 5 and 9) ─────────────
-- 222's body, verbatim, with three changes marked 265.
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
  v_uid         uuid := auth.uid();
  v_campaign    public.campaigns%rowtype;
  v_count       int;
  v_session     uuid;
  v_hours       int;
  v_pay_by      timestamptz;
  v_description text;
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

  perform public.assert_can_publish_in(v_campaign.vertical_key);

  if v_campaign.status <> 'mentor_accepted' then
    raise exception 'CAMPAIGN_CLOSED';
  end if;

  -- 265 (4). A class its partner WITHDREW from is not this pool's class any
  -- more — the pool was handed back. Every other class still blocks.
  if exists (select 1 from public.sessions s
              where s.campaign_id = p_campaign_id
                and not (s.status = 'cancelled' and s.withdrawn_at is not null)) then
    raise exception 'CONFLICT: this campaign already has a session';
  end if;

  select count(*) into v_count
  from public.campaign_members where campaign_id = p_campaign_id;

  if v_count < v_campaign.floor_learners then
    raise exception 'FLOOR_NOT_REACHED';
  end if;

  -- 265 (9). The plan the members agreed to travels with the class.
  v_description := nullif(concat_ws(E'\n\n',
    nullif(trim(coalesce(v_campaign.description, '')), ''),
    case when nullif(trim(coalesce(v_campaign.mentor_outline, '')), '') is not null
         then 'Plan agreed with the group: ' || trim(v_campaign.mentor_outline) end), '');

  insert into public.sessions
    (campaign_id, mentor_id, title, vertical_key, description, price_paise,
     mode, scheduled_at, duration_minutes, timezone, floor_learners, capacity)
  values
    (p_campaign_id, v_uid, v_campaign.title, v_campaign.vertical_key,
     v_description, v_campaign.per_learner_paise,
     p_mode, p_scheduled_at, p_duration_minutes, p_timezone,
     v_campaign.floor_learners, greatest(v_count, v_campaign.floor_learners))
  returning id into v_session;

  -- 265 (5). Every committed learner gets a seat. Free means the seat is
  -- theirs now; paid means it is KEPT FOR THEM for the members' window,
  -- stamped here so 188's 15-minute checkout hold does not apply. The
  -- trigger keeps an explicit deadline on a definer's insert (188:164).
  select pool_member_window_hours into v_hours from public.reservation_settings where id = 1;
  v_pay_by := case when v_campaign.per_learner_paise = 0 then null
                   else now() + make_interval(hours => coalesce(v_hours, 48)) end;

  insert into public.session_participants (session_id, user_id, seat_status, reserved_until)
  select v_session, m.user_id,
         case when v_campaign.per_learner_paise = 0 then 'confirmed' else 'reserved' end,
         v_pay_by
  from public.campaign_members m
  where m.campaign_id = p_campaign_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'session.confirmed', 'session', v_session::text,
     json_build_object('campaign_id', p_campaign_id, 'learners', v_count,
                       'price_paise', v_campaign.per_learner_paise,
                       'members_pay_by', v_pay_by)::jsonb);

  return json_build_object(
    'session_id', v_session,
    'learners', v_count,
    'free', v_campaign.per_learner_paise = 0,
    'members_pay_by', v_pay_by
  );
end;
$$;

comment on function public.confirm_campaign_session is
  'Turns an accepted pool into a real class. 222: re-checks the track. 265: members'' seats are kept for them for pool_member_window_hours, the agreed plan is carried into the description, and a class the partner withdrew from no longer blocks a reopened pool.';


-- ── 8. A partner withdraws, and the pool survives (defect 4) ───────────
-- 030's body, verbatim, with the deadline extension marked 265.
create or replace function public.mentor_withdraw(p_session_id uuid, p_reason text)
returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_delivered int;
  v_refunded int := 0;
  v_result json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'REASON_REQUIRED'; end if;

  select * into v_session from public.sessions where id = p_session_id;
  if v_session.id is null then raise exception 'NOT_FOUND'; end if;
  if v_session.mentor_id <> v_uid then raise exception 'FORBIDDEN'; end if;

  if v_session.status not in ('scheduled', 'confirmed') then
    raise exception 'INVALID_TRANSITION';
  end if;

  select count(*) into v_delivered
    from public.session_deliverables
   where session_id = p_session_id and completed_at is not null;

  if v_delivered > 0 then
    raise exception 'MILESTONES_ALREADY_DELIVERED';
  end if;

  update public.sessions
     set status = 'cancelled',
         withdrawn_at = now(),
         withdrawn_reason = p_reason,
         cancelled_at = now(),
         cancelled_by = v_uid,
         cancelled_reason = 'Mentor withdrew before delivery',
         updated_at = now()
   where id = p_session_id;

  v_result := public.auto_refund_session(p_session_id);
  v_refunded := coalesce((v_result->>'refunded')::int, 0);

  -- ⚠️  THE POOL SURVIVES. Members stay, the price lock lifts, and it goes
  --     back on the partner feed.
  --
  --     265: AND IT GETS TIME TO BE TAKEN AGAIN. A pool is usually accepted
  --     well before its class runs, so by the time a partner withdraws its
  --     original deadline has often passed — and an open pool past its
  --     deadline is expired by the sweep (defect 3). Fourteen days from now,
  --     or the original deadline if that is later.
  if v_session.campaign_id is not null then
    update public.campaigns
       set status = 'open_to_mentors', mentor_id = null, mentor_outline = null,
           expires_at = greatest(expires_at, now() + interval '14 days'),
           updated_at = now()
     where id = v_session.campaign_id;
  end if;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'session.mentor_withdrew', 'session', p_session_id::text,
          json_build_object('reason', p_reason, 'orders_refunded', v_refunded,
                            'pool_reopened', v_session.campaign_id is not null));

  return json_build_object(
    'orders_refunded', v_refunded,
    'pool_reopened', v_session.campaign_id is not null,
    'abandonment_flag', false
  );
end;
$$;


-- ── 9. A seat's hold: a client never chooses its own (defect 5) ────────
-- 188's body, with the client branch added. ⚠️  NO LONGER SECURITY DEFINER:
-- it reads `current_user`. It reads only `reservation_settings`, whose
-- policy is `for select using (true)` (188:141).
create or replace function public.stamp_reservation_deadline()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_minutes int;
begin
  if new.seat_status = 'reserved' then
    if public.is_direct_client_write() then
      -- A client gets the checkout hold, whatever it sent, and cannot
      -- stretch one it already has.
      if tg_op = 'INSERT' or old.seat_status <> 'reserved' then
        select hold_minutes into v_minutes from public.reservation_settings where id = 1;
        new.reserved_until := now() + make_interval(mins => coalesce(v_minutes, 15));
      else
        new.reserved_until := old.reserved_until;
      end if;
    -- Keep an existing deadline on re-reservation: refreshing it on every
    -- touch would let a client hold a seat indefinitely by re-opening
    -- checkout, which is the leak wearing a different hat.
    elsif new.reserved_until is null
       or (tg_op = 'UPDATE' and old.seat_status <> 'reserved') then
      select hold_minutes into v_minutes from public.reservation_settings where id = 1;
      new.reserved_until := now() + make_interval(mins => coalesce(v_minutes, 15));
    end if;
  else
    -- A confirmed seat is theirs; a released one is gone. Neither expires.
    new.reserved_until := null;
  end if;
  return new;
end;
$$;


-- ── 10. The payee follows the class when it changes hands (defect 6) ───
--
-- A trigger rather than an edit to `settle_replacement` (132): that is the
-- only writer of `sessions.mentor_id` today, and 256 keeps clients off the
-- column, but the rule "the person teaching is the person paid" must hold
-- for the next writer too.
create or replace function public.repoint_unreleased_orders_to_new_partner()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_moved uuid[];
  v_kept  int;
begin
  if new.mentor_id is not distinct from old.mentor_id or new.mentor_id is null then
    return new;
  end if;

  with moved as (
    update public.payment_orders o
       set mentor_id = new.mentor_id
     where o.session_id = new.id
       and o.mentor_id = old.mentor_id
       and o.status in ('created', 'attempted', 'paid_held')
       -- 040's own definition of "paid out": any of these is money that
       -- left, or is leaving, for the person it was released to.
       and not exists (
             select 1 from public.payouts p
              where p.order_id = o.id
                and p.status in ('pending', 'processing', 'paid', 'failed'))
    returning o.id
  )
  select coalesce(array_agg(moved.id), '{}'::uuid[]) into v_moved from moved;

  select count(*) into v_kept
    from public.payment_orders o
   where o.session_id = new.id and o.mentor_id = old.mentor_id;

  -- The pool names whoever teaches its class.
  if new.campaign_id is not null then
    update public.campaigns c
       set mentor_id = new.mentor_id, updated_at = now()
     where c.id = new.campaign_id
       and c.mentor_id = old.mentor_id
       and c.status = 'mentor_accepted';
  end if;

  if cardinality(v_moved) > 0 or v_kept > 0 then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (auth.uid(), 'system', 'payment_order.payee_repointed', 'session', new.id::text,
       jsonb_build_object('from', old.mentor_id, 'to', new.mentor_id,
                          'orders_repointed', to_jsonb(v_moved),
                          'orders_left_with_previous_partner', v_kept));
  end if;

  return new;
end;
$$;

drop trigger if exists trg_session_payee_follows_partner on public.sessions;
create trigger trg_session_payee_follows_partner
  after update of mentor_id on public.sessions
  for each row execute function public.repoint_unreleased_orders_to_new_partner();


-- ── 11. Offers and invitations ─────────────────────────────────────────

create table public.campaign_partner_offers (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns(id) on delete cascade,
  partner_id   uuid not null references public.profiles(id) on delete cascade,
  -- The plan, never a price: the members' price is locked (010) and a
  -- partner accepts a known number rather than naming one.
  outline      text not null check (length(trim(outline)) between 10 and 4000),
  status       text not null default 'open'
               check (status in ('open', 'withdrawn', 'chosen', 'closed')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  decided_at   timestamptz
);

comment on table public.campaign_partner_offers is
  '265: a verified partner''s offer to teach an open pool, with their plan. The pool''s creator chooses one; the rest close. Written only by definer RPCs.';

-- One live offer per partner per pool.
create unique index campaign_partner_offers_one_live
  on public.campaign_partner_offers (campaign_id, partner_id)
  where status = 'open';
create index idx_campaign_partner_offers_campaign
  on public.campaign_partner_offers (campaign_id, status, created_at);
create index idx_campaign_partner_offers_partner
  on public.campaign_partner_offers (partner_id, status);

create trigger trg_touch_campaign_partner_offers before update on public.campaign_partner_offers
  for each row execute function public.touch_updated_at();

create table public.campaign_partner_invites (
  campaign_id  uuid not null references public.campaigns(id) on delete cascade,
  partner_id   uuid not null references public.profiles(id) on delete cascade,
  invited_by   uuid not null references public.profiles(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (campaign_id, partner_id)
);

comment on table public.campaign_partner_invites is
  '265: the creator asked this partner to offer. An invitation is not an offer and decides nothing.';

alter table public.campaign_partner_offers  enable row level security;
alter table public.campaign_partner_invites enable row level security;

-- Readable by the partner who offered, the pool's creator and staff.
create policy campaign_partner_offers_party_read on public.campaign_partner_offers
  for select using (
    partner_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.campaigns c
                where c.id = campaign_partner_offers.campaign_id
                  and c.originator_id = auth.uid())
  );

create policy campaign_partner_invites_party_read on public.campaign_partner_invites
  for select using (
    partner_id = auth.uid() or invited_by = auth.uid() or public.is_admin()
  );

-- No write policy on either table: the RPCs are the only door. And the
-- table grants go too, because a policy-less write on Supabase is refused by
-- RLS but a revoked grant also says so to anyone reading the schema (225).
revoke all on public.campaign_partner_offers  from anon;
revoke all on public.campaign_partner_invites from anon;
revoke insert, update, delete on public.campaign_partner_offers  from authenticated;
revoke insert, update, delete on public.campaign_partner_invites from authenticated;


-- ── 12. The RPCs ───────────────────────────────────────────────────────

create or replace function public.offer_to_teach_pool(p_campaign_id uuid, p_outline text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_outline  text := trim(coalesce(p_outline, ''));
  v_refusal  text;
  v_offer_id uuid;
  v_invited  boolean;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.pool_partner_choice_on() then raise exception 'FEATURE_DISABLED'; end if;

  -- The same row lock as accepting and choosing, so an offer cannot land on
  -- a pool that is being chosen for at the same moment.
  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND: no such campaign'; end if;
  if v_campaign.status <> 'open_to_mentors' then raise exception 'CAMPAIGN_CLOSED'; end if;
  if v_campaign.expires_at <= now() then
    raise exception 'POOL_DEADLINE_PASSED: this pool reached its deadline, so it is no longer taking offers';
  end if;
  if v_campaign.originator_id = v_uid or exists (
       select 1 from public.campaign_members m
        where m.campaign_id = p_campaign_id and m.user_id = v_uid) then
    raise exception 'OWN_POOL: you are in this pool as a learner, so another partner teaches it';
  end if;

  v_refusal := public.pool_partner_refusal(v_uid, v_campaign.vertical_key);
  if v_refusal = 'ROLE_NOT_HELD' then
    raise exception 'ROLE_NOT_HELD';
  elsif v_refusal = 'VERIFICATION_PENDING' then
    raise exception 'VERIFICATION_PENDING';
  elsif v_refusal = 'PUBLISHING_RESTRICTED' then
    raise exception 'PUBLISHING_RESTRICTED: your delivery record is under review, so new classes are paused. Classes you have already sold are unaffected.';
  elsif v_refusal = 'NOT_VERIFIED_IN_DOMAIN' then
    raise exception 'NOT_VERIFIED_IN_DOMAIN: you are not verified in %', v_campaign.vertical_key;
  elsif v_refusal is not null then
    raise exception 'FORBIDDEN: %', v_refusal;
  end if;

  if length(v_outline) < 10 then
    raise exception 'VALIDATION_FAILED: describe what you will teach in at least 10 characters';
  end if;
  if length(v_outline) > 4000 then
    raise exception 'VALIDATION_FAILED: keep the plan under 4000 characters';
  end if;

  if exists (select 1 from public.campaign_partner_offers o
              where o.campaign_id = p_campaign_id and o.partner_id = v_uid and o.status = 'open') then
    raise exception 'CONFLICT: you already have an offer on this pool - withdraw it to write a new one';
  end if;

  insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
  values (p_campaign_id, v_uid, v_outline)
  returning id into v_offer_id;

  v_invited := exists (select 1 from public.campaign_partner_invites i
                        where i.campaign_id = p_campaign_id and i.partner_id = v_uid);

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'campaign.offer_made', 'campaign', p_campaign_id::text,
          jsonb_build_object('offer_id', v_offer_id, 'invited', v_invited));

  return json_build_object(
    'offer_id', v_offer_id,
    'campaign_id', p_campaign_id,
    'originator_id', v_campaign.originator_id,
    'campaign_title', v_campaign.title,
    'invited', v_invited
  );
end;
$$;

-- No flag check, deliberately: taking back your own offer only ever
-- reduces what exists, and must work after the switch goes off.
create or replace function public.withdraw_pool_offer(p_offer_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_offer public.campaign_partner_offers%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_offer from public.campaign_partner_offers where id = p_offer_id for update;
  if not found then raise exception 'NOT_FOUND: no such offer'; end if;
  if v_offer.partner_id <> v_uid then
    raise exception 'FORBIDDEN: only the partner who made an offer can withdraw it';
  end if;
  if v_offer.status <> 'open' then
    raise exception 'CONFLICT: this offer is no longer open';
  end if;

  update public.campaign_partner_offers
     set status = 'withdrawn', decided_at = now()
   where id = p_offer_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid, 'mentor', 'campaign.offer_withdrawn', 'campaign', v_offer.campaign_id::text,
          jsonb_build_object('offer_id', p_offer_id));

  return json_build_object('offer_id', p_offer_id, 'campaign_id', v_offer.campaign_id,
                           'status', 'withdrawn');
end;
$$;

create or replace function public.invite_partner_to_pool(p_campaign_id uuid, p_username text)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_campaign public.campaigns%rowtype;
  v_handle   text := lower(regexp_replace(trim(coalesce(p_username, '')), '^@', ''));
  v_matches  uuid[];
  v_partner  uuid;
  v_name     text;
  v_inserted int := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.pool_partner_choice_on() then raise exception 'FEATURE_DISABLED'; end if;
  if v_handle = '' then
    raise exception 'VALIDATION_FAILED: enter the partner''s username';
  end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id for update;
  if not found then raise exception 'NOT_FOUND: no such campaign'; end if;
  if v_campaign.originator_id <> v_uid then
    raise exception 'FORBIDDEN: only the person who started this pool can invite a partner to it';
  end if;
  if v_campaign.status <> 'open_to_mentors' then raise exception 'CAMPAIGN_CLOSED'; end if;
  if v_campaign.expires_at <= now() then
    raise exception 'POOL_DEADLINE_PASSED: this pool reached its deadline, so it can no longer invite a partner';
  end if;

  -- Resolved as every other username picker resolves (076, 078): exact,
  -- case-insensitive. 034's index makes two matches impossible today; an
  -- ambiguous match is still refused rather than guessed.
  select coalesce(array_agg(p.id), '{}'::uuid[]) into v_matches
    from public.profiles p
   where lower(p.username) = v_handle;
  if cardinality(v_matches) = 0 then
    raise exception 'NOT_FOUND: nobody has that username';
  end if;
  if cardinality(v_matches) > 1 then
    raise exception 'VALIDATION_FAILED: more than one person matches that username - check it with them';
  end if;
  v_partner := v_matches[1];

  if v_partner = v_uid or exists (
       select 1 from public.campaign_members m
        where m.campaign_id = p_campaign_id and m.user_id = v_partner) then
    raise exception 'OWN_POOL: that person is in this pool as a learner, so they cannot teach it';
  end if;

  -- Says THAT they cannot, never why: a partner's restriction is not the
  -- creator's business.
  if public.pool_partner_refusal(v_partner, v_campaign.vertical_key) is not null then
    raise exception 'PARTNER_NOT_ELIGIBLE: that person is not a verified partner for this pool''s track';
  end if;

  if (select count(*) from public.campaign_partner_invites i where i.campaign_id = p_campaign_id) >= 20
     and not exists (select 1 from public.campaign_partner_invites i
                      where i.campaign_id = p_campaign_id and i.partner_id = v_partner) then
    raise exception 'CONFLICT: this pool has already invited 20 partners';
  end if;

  insert into public.campaign_partner_invites (campaign_id, partner_id, invited_by)
  values (p_campaign_id, v_partner, v_uid)
  on conflict (campaign_id, partner_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted > 0 then
    insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values (v_uid,
            coalesce((select pr.active_role from public.profiles pr where pr.id = v_uid), 'learner'),
            'campaign.partner_invited', 'campaign', p_campaign_id::text,
            jsonb_build_object('partner_id', v_partner));
  end if;

  select pr.full_name into v_name from public.profiles pr where pr.id = v_partner;

  return json_build_object(
    'campaign_id', p_campaign_id,
    'partner_id', v_partner,
    'partner_name', v_name,
    'invited', v_inserted > 0,
    'campaign_title', v_campaign.title
  );
end;
$$;

/**
 * The creator chooses. The SAME transition as `mentor_accept_campaign`, with
 * the same checks, under the same row lock — the only difference is who
 * decides.
 */
create or replace function public.choose_pool_partner(p_offer_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_offer    public.campaign_partner_offers%rowtype;
  v_campaign public.campaigns%rowtype;
  v_closed   json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not public.pool_partner_choice_on() then raise exception 'FEATURE_DISABLED'; end if;

  select * into v_offer from public.campaign_partner_offers where id = p_offer_id;
  if not found then raise exception 'NOT_FOUND: no such offer'; end if;

  -- The pool first, then the offer — the order offer_to_teach_pool takes —
  -- so the two cannot deadlock. The offer is re-read under its own lock.
  select * into v_campaign from public.campaigns where id = v_offer.campaign_id for update;
  if not found then raise exception 'NOT_FOUND: no such campaign'; end if;
  select * into v_offer from public.campaign_partner_offers where id = p_offer_id for update;
  if not found then raise exception 'NOT_FOUND: no such offer'; end if;

  if v_campaign.originator_id <> v_uid then
    raise exception 'FORBIDDEN: only the person who started this pool chooses its partner';
  end if;
  if v_campaign.status <> 'open_to_mentors' then raise exception 'CAMPAIGN_CLOSED'; end if;
  if v_campaign.expires_at <= now() then
    raise exception 'POOL_DEADLINE_PASSED: this pool reached its deadline, so a partner can no longer be chosen';
  end if;
  if v_offer.status <> 'open' then
    raise exception 'CONFLICT: that offer was withdrawn or has closed';
  end if;
  if v_offer.partner_id = v_uid or exists (
       select 1 from public.campaign_members m
        where m.campaign_id = v_campaign.id and m.user_id = v_offer.partner_id) then
    raise exception 'OWN_POOL: that person is in this pool as a learner, so they cannot teach it';
  end if;
  -- Re-checked now, not trusted from when they offered: a credential can be
  -- revoked and a restriction imposed in between.
  if public.pool_partner_refusal(v_offer.partner_id, v_campaign.vertical_key) is not null then
    raise exception 'PARTNER_NOT_ELIGIBLE: that partner can no longer teach this pool''s track';
  end if;

  update public.campaigns
     set status = 'mentor_accepted', mentor_id = v_offer.partner_id, mentor_outline = v_offer.outline
   where id = v_campaign.id;

  update public.campaign_partner_offers
     set status = 'chosen', decided_at = now()
   where id = p_offer_id;

  with closed_offers as (
    update public.campaign_partner_offers o
       set status = 'closed', decided_at = now()
     where o.campaign_id = v_campaign.id and o.status = 'open' and o.id <> p_offer_id
    returning o.id, o.partner_id
  )
  select coalesce(json_agg(json_build_object('offer_id', closed_offers.id,
                                             'partner_id', closed_offers.partner_id)), '[]'::json)
    into v_closed
    from closed_offers;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values (v_uid,
          coalesce((select pr.active_role from public.profiles pr where pr.id = v_uid), 'learner'),
          'campaign.partner_chosen', 'campaign', v_campaign.id::text,
          jsonb_build_object('offer_id', p_offer_id, 'partner_id', v_offer.partner_id,
                             'per_learner_paise', v_campaign.per_learner_paise,
                             'offers_closed', json_array_length(v_closed)));

  return json_build_object(
    'campaign_id', v_campaign.id,
    'mentor_id', v_offer.partner_id,
    'per_learner_paise', v_campaign.per_learner_paise,
    'offer_id', p_offer_id,
    'campaign_title', v_campaign.title,
    'closed', v_closed
  );
end;
$$;

/**
 * What the pool page shows about who may teach it, for the signed-in viewer.
 *
 * ⚠️  THE PAGE ASKS THE DATABASE, SO THE TWO CANNOT DISAGREE (defect 8).
 *     `refusal` and `canAccept` come from `pool_partner_refusal`, the rule
 *     the accept path enforces, `general` included.
 *
 * ⚠️  `returns json`, not `returns table`: 065, 117 and 060 were output
 *     column names shadowing real columns. A JSON object has none.
 */
create or replace function public.pool_partner_view(p_campaign_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_campaign   public.campaigns%rowtype;
  v_choice     boolean := public.pool_partner_choice_on();
  v_staff      boolean := public.is_admin();
  v_creator    boolean;
  v_in_pool    boolean;
  v_is_partner boolean;
  v_refusal    text;
  v_open       boolean;
  v_invited    boolean;
  v_my_offer   json;
  v_offers     json := '[]'::json;
  v_invites    json := '[]'::json;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;

  select * into v_campaign from public.campaigns where id = p_campaign_id;
  if not found then raise exception 'NOT_FOUND: no such campaign'; end if;

  v_creator := v_campaign.originator_id = v_uid;
  v_in_pool := v_creator or exists (
    select 1 from public.campaign_members m
     where m.campaign_id = p_campaign_id and m.user_id = v_uid);
  v_is_partner := exists (
    select 1 from public.role_memberships r
     where r.user_id = v_uid and r.role = 'mentor' and r.status = 'active');
  v_refusal := public.pool_partner_refusal(v_uid, v_campaign.vertical_key);
  v_open := v_campaign.status = 'open_to_mentors'
            and v_campaign.mentor_id is null
            and v_campaign.expires_at > now();
  v_invited := exists (
    select 1 from public.campaign_partner_invites i
     where i.campaign_id = p_campaign_id and i.partner_id = v_uid);

  select json_build_object('id', o.id, 'outline', o.outline, 'status', o.status,
                           'createdAt', o.created_at)
    into v_my_offer
    from public.campaign_partner_offers o
   where o.campaign_id = p_campaign_id and o.partner_id = v_uid and o.status = 'open'
   limit 1;

  if v_creator or v_staff then
    select coalesce(json_agg(json_build_object(
             'id', o.id,
             'partnerId', o.partner_id,
             'partnerName', pr.full_name,
             'verifiedTitle', mp.verified_title,
             'outline', o.outline,
             'status', o.status,
             'createdAt', o.created_at,
             -- The seal is for a credential in THIS track, and `general`
             -- carries none (026).
             'holdsTrackCredential', public.is_verified_in_domain(o.partner_id, v_campaign.vertical_key),
             'invited', exists (select 1 from public.campaign_partner_invites i
                                 where i.campaign_id = o.campaign_id and i.partner_id = o.partner_id)
           ) order by o.created_at), '[]'::json)
      into v_offers
      from public.campaign_partner_offers o
      left join public.profiles pr on pr.id = o.partner_id
      left join public.mentor_profiles mp on mp.user_id = o.partner_id
     where o.campaign_id = p_campaign_id and o.status in ('open', 'chosen');

    select coalesce(json_agg(json_build_object(
             'partnerId', i.partner_id,
             'partnerName', pr.full_name,
             'username', pr.username,
             'invitedAt', i.created_at,
             'offered', exists (select 1 from public.campaign_partner_offers o
                                 where o.campaign_id = i.campaign_id and o.partner_id = i.partner_id
                                   and o.status in ('open', 'chosen'))
           ) order by i.created_at), '[]'::json)
      into v_invites
      from public.campaign_partner_invites i
      left join public.profiles pr on pr.id = i.partner_id
     where i.campaign_id = p_campaign_id;
  end if;

  return json_build_object(
    'campaignId', p_campaign_id,
    'choiceMode', v_choice,
    'status', v_campaign.status,
    'deadlinePassed', v_campaign.expires_at <= now(),
    'isCreator', v_creator,
    'inPool', v_in_pool,
    'isPartner', v_is_partner,
    'refusal', v_refusal,
    'canAccept', (not v_choice) and v_open and not v_in_pool and v_refusal is null,
    'canOffer', v_choice and v_open and not v_in_pool and v_refusal is null and v_my_offer is null,
    'canChoose', v_choice and v_open and v_creator,
    'canInvite', v_choice and v_open and v_creator,
    'invitedMe', v_invited,
    'myOffer', v_my_offer,
    'offers', v_offers,
    'invites', v_invites
  );
end;
$$;


-- ── 13. Grants ─────────────────────────────────────────────────────────
-- ⚠️  `revoke … from public` does NOT remove Supabase's default grants to
--     `anon` and `authenticated` (225). Each is named.

revoke all on function public.pool_partner_choice_on() from public, anon;
grant execute on function public.pool_partner_choice_on() to authenticated, service_role;

-- Internal composition only: reached through the definer functions above.
revoke all on function public.pool_partner_refusal(uuid, text) from public, anon, authenticated;
grant execute on function public.pool_partner_refusal(uuid, text) to service_role;
revoke all on function public.campaign_reopen_is_a_withdrawal(uuid) from public, anon, authenticated;
grant execute on function public.campaign_reopen_is_a_withdrawal(uuid) to service_role;
revoke all on function public.repoint_unreleased_orders_to_new_partner() from public, anon, authenticated;

-- The direct-write guard runs AS THE CLIENT, so the client must be able to
-- call what it calls. The pure helpers hold no data.
grant execute on function public.campaign_protected_columns() to authenticated, service_role;
grant execute on function public.campaign_protected_changes(jsonb, jsonb) to authenticated, service_role;
grant execute on function public.campaign_insert_protected(jsonb) to authenticated, service_role;

revoke all on function public.offer_to_teach_pool(uuid, text) from public, anon;
grant execute on function public.offer_to_teach_pool(uuid, text) to authenticated, service_role;
revoke all on function public.withdraw_pool_offer(uuid) from public, anon;
grant execute on function public.withdraw_pool_offer(uuid) to authenticated, service_role;
revoke all on function public.invite_partner_to_pool(uuid, text) from public, anon;
grant execute on function public.invite_partner_to_pool(uuid, text) to authenticated, service_role;
revoke all on function public.choose_pool_partner(uuid) from public, anon;
grant execute on function public.choose_pool_partner(uuid) to authenticated, service_role;
revoke all on function public.pool_partner_view(uuid) from public, anon;
grant execute on function public.pool_partner_view(uuid) to authenticated, service_role;


-- ═══════════════════════════════════════════════════════════════════════
--  14. THE PROOF — every function above CALLED, through its refusals AND
--      its success, against fixtures built here and ROLLED BACK.
--
--  `create function` validates plpgsql syntactically and never resolves
--  identifiers. This repository has shipped an uncallable body seven times
--  (164, 065, 117, 060, 125, 207, 211). Applying this file proves nothing
--  about any body in it; calling them does.
--
--  211's lessons: the fixture is built here, NOTHING is deleted to tidy up,
--  and the rollback IS the cleanup. No real order, seat or pool is touched.
--  Control-flow strings are lower case or start with a digit, so
--  `codes.test.ts` does not read them as API codes.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_stage   text := 'arrange';
  v_track   text;
  v_other   text;
  v_c       uuid := gen_random_uuid();   -- creator: a learner who also holds the track
  v_m       uuid := gen_random_uuid();   -- a second member
  v_r       uuid := gen_random_uuid();   -- partner verified in the track
  v_r2      uuid := gen_random_uuid();   -- a second partner in the track, invited by name
  v_w       uuid := gen_random_uuid();   -- partner verified only in another track
  v_s       uuid := gen_random_uuid();   -- a stranger learner
  v_r2_name text := 'p265-' || substr(md5(random()::text), 1, 10);
  v_s_name  text := 'p265-' || substr(md5(random()::text), 1, 10);
  v_pay     uuid;   -- paid, open: accept, confirm, seats, payee
  v_late    uuid;   -- open, past its deadline
  v_gather  uuid;   -- gathering, viable
  v_thin    uuid;   -- gathering, not viable
  v_wd      uuid;   -- withdraw and reopen
  v_choice  uuid;   -- offers and the choice
  v_choice_late uuid;
  v_sess    uuid;
  v_sess_wd uuid;
  v_sess_wd2 uuid;
  v_res     json;
  v_text    text;
  v_n       int;
  v_hours   int;
  v_o1      uuid;
  v_o2      uuid;
  v_o3      uuid;
  v_offer_r  uuid;
  v_offer_r2 uuid;
  v_offer_late uuid;
  v_row     record;
begin
  begin
    -- ── Arrange ───────────────────────────────────────────────────────
    select v.key into v_track from public.verticals v
     where v.enabled and v.key <> 'general' order by v.key limit 1;
    select v.key into v_other from public.verticals v
     where v.enabled and v.key <> 'general' and v.key <> v_track order by v.key limit 1;
    if v_track is null or v_other is null then
      raise exception 'pool-265-probe-skip: fewer than two enabled tracks to tell apart';
    end if;

    -- `handle_new_user` (005) makes the profile and an active learner role.
    insert into auth.users (id) values (v_c), (v_m), (v_r), (v_r2), (v_w), (v_s);
    insert into public.profiles (id, full_name) values
      (v_c, '265 probe - creator'), (v_m, '265 probe - member'),
      (v_r, '265 probe - partner'), (v_r2, '265 probe - invited partner'),
      (v_w, '265 probe - other track partner'), (v_s, '265 probe - stranger')
      on conflict (id) do update set full_name = excluded.full_name;
    update public.profiles set username = v_r2_name where id = v_r2;
    update public.profiles set username = v_s_name where id = v_s;

    insert into public.role_memberships (user_id, role, status) values
      (v_c, 'learner', 'active'), (v_c, 'mentor', 'active'),
      (v_m, 'learner', 'active'), (v_s, 'learner', 'active'),
      (v_r, 'mentor', 'active'), (v_r2, 'mentor', 'active'), (v_w, 'mentor', 'active')
      on conflict (user_id, role) do nothing;

    -- `do nothing`, never `do update`: a verified title is written once and
    -- is immutable by trigger (011).
    insert into public.mentor_profiles (user_id, verified_title) values
      (v_c, '265 probe qualifier'), (v_r, '265 probe qualifier'),
      (v_r2, '265 probe qualifier'), (v_w, '265 probe qualifier')
      on conflict (user_id) do nothing;

    insert into public.mentor_credentials (user_id, domain, verified_title, evidence_class) values
      (v_c, v_track, '265 probe qualifier', 'document'),
      (v_r, v_track, '265 probe qualifier', 'document'),
      (v_r2, v_track, '265 probe qualifier', 'document'),
      (v_w, v_other, '265 probe qualifier', 'document');

    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at, description)
    values (v_c, '265 probe pool - paid', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '30 days', 'We want this taught.')
    returning id into v_pay;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_c, '265 probe pool - late', v_track, 0, 0, 1,
            'open_to_mentors', now() - interval '1 hour')
    returning id into v_late;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_c, '265 probe pool - gathering', v_track, 0, 0, 1,
            'gathering_learners', now() + interval '30 days')
    returning id into v_gather;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_c, '265 probe pool - thin', v_track, 0, 0, 5,
            'gathering_learners', now() + interval '30 days')
    returning id into v_thin;
    -- A deadline one day out, so the reopen has something to extend.
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_c, '265 probe pool - withdrawal', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '1 day')
    returning id into v_wd;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_c, '265 probe pool - choice', v_track, 10000, 10000, 1,
            'open_to_mentors', now() + interval '30 days')
    returning id into v_choice;
    insert into public.campaigns
      (originator_id, title, vertical_key, per_learner_paise, viability_paise,
       floor_learners, status, expires_at)
    values (v_c, '265 probe pool - choice late', v_track, 10000, 10000, 1,
            'open_to_mentors', now() - interval '1 hour')
    returning id into v_choice_late;

    insert into public.campaign_members (campaign_id, user_id, invite_depth) values
      (v_pay, v_c, 0), (v_pay, v_m, 1),
      (v_late, v_c, 0), (v_gather, v_c, 0), (v_thin, v_c, 0),
      (v_wd, v_c, 0), (v_wd, v_m, 1),
      (v_choice, v_c, 0), (v_choice, v_m, 1), (v_choice_late, v_c, 0);

    -- An offer already standing on the late pool, written as the owner,
    -- so the choice can be refused on the deadline alone.
    insert into public.campaign_partner_offers (campaign_id, partner_id, outline)
    values (v_choice_late, v_r, 'an offer written before the deadline')
    returning id into v_offer_late;

    if exists (select 1 from public.feature_flags
                where key = 'enablePoolPartnerChoice' and rollout = 'all') then
      raise exception 'pool-265-probe-skip: enablePoolPartnerChoice is already on here, so the off case cannot be shown';
    end if;

    select pool_member_window_hours into v_hours from public.reservation_settings where id = 1;
    if v_hours is null then
      raise exception 'pool-265-probe-skip: reservation_settings has no row 1';
    end if;

    -- ── Act ───────────────────────────────────────────────────────────
    v_stage := 'act';

    -- 0. The eligibility helper agrees with `assert_can_publish_in`.
    perform set_config('request.jwt.claim.sub', v_r::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r::text, 'role', 'authenticated')::text, true);
    perform public.assert_can_publish_in(v_track);
    if public.pool_partner_refusal(v_r, v_track) is not null then
      raise exception '265: pool_partner_refusal refused a partner assert_can_publish_in accepts';
    end if;
    perform set_config('request.jwt.claim.sub', v_w::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_w::text, 'role', 'authenticated')::text, true);
    begin
      perform public.assert_can_publish_in(v_track);
      raise exception '265: assert_can_publish_in let a partner into a track they do not hold';
    exception when others then
      if sqlerrm not like 'NOT_VERIFIED_IN_DOMAIN%' then raise; end if;
    end;
    if public.pool_partner_refusal(v_w, v_track) is distinct from 'NOT_VERIFIED_IN_DOMAIN' then
      raise exception '265: pool_partner_refusal disagrees with assert_can_publish_in on another track';
    end if;
    perform public.assert_can_publish_in('general');
    if public.pool_partner_refusal(v_w, 'general') is not null then
      raise exception '265: pool_partner_refusal closed the general track';
    end if;
    if public.pool_partner_refusal(v_s, v_track) is distinct from 'ROLE_NOT_HELD' then
      raise exception '265: pool_partner_refusal let a learner with no partner role through';
    end if;

    -- 1. set_campaign_status_if checks its caller.
    perform set_config('request.jwt.claim.sub', v_s::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_s::text, 'role', 'authenticated')::text, true);
    begin
      perform public.set_campaign_status_if(v_pay, 'open_to_mentors', 'mentor_accepted');
      raise exception '265: a stranger moved a pool to mentor_accepted with no partner';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.set_campaign_status_if(v_pay, 'open_to_mentors', 'expired');
      raise exception '265: a stranger expired somebody else''s pool';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.set_campaign_status_if(v_gather, 'gathering_learners', 'open_to_mentors');
      raise exception '265: a stranger opened a pool they are not in';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_c::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_c::text, 'role', 'authenticated')::text, true);
    begin
      perform public.set_campaign_status_if(v_pay, 'open_to_mentors', 'cancelled');
      raise exception '265: the creator cancelled a pool through the status door';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    v_text := public.set_campaign_status_if(v_gather, 'gathering_learners', 'open_to_mentors');
    if v_text <> 'open_to_mentors' then
      raise exception '265: a member could not open their own viable pool (got %)', v_text;
    end if;
    v_text := public.set_campaign_status_if(v_thin, 'gathering_learners', 'open_to_mentors');
    if v_text <> 'gathering_learners' then
      raise exception '265: a pool below its floor was opened (got %)', v_text;
    end if;

    -- 2. The direct-write guard: pure parts, then a real client write.
    if public.campaign_protected_changes(
         '{"status":"open_to_mentors","title":"A"}'::jsonb,
         '{"status":"mentor_accepted","title":"A"}'::jsonb) is distinct from array['status']::text[] then
      raise exception '265: a status change was not caught';
    end if;
    if public.campaign_protected_changes(
         '{"title":"A","description":"x"}'::jsonb,
         '{"title":"B","description":"y"}'::jsonb) is distinct from '{}'::text[] then
      raise exception '265: a title edit was refused';
    end if;
    if public.campaign_insert_protected('{"status":"gathering_learners","mentor_id":null}'::jsonb)
         is distinct from '{}'::text[]
       or public.campaign_insert_protected('{"status":"open_to_mentors","mentor_id":"00000000-0000-0000-0000-000000000001"}'::jsonb)
         is distinct from array['mentor_id', 'status']::text[] then
      raise exception '265: the insert rule is wrong';
    end if;
    -- As the creator, under the real client role. A row RLS hides is a
    -- silent zero-row update, not a refusal, so that case is reported as
    -- not demonstrable here rather than passed.
    begin
      set local role authenticated;
      update public.campaigns set status = 'mentor_accepted', mentor_id = v_r where id = v_pay;
      get diagnostics v_n = row_count;
      reset role;
      if v_n = 0 then
        raise exception 'pool-265-client-write-unseen';
      end if;
      raise exception '265: a client wrote a pool''s status and partner straight onto the row';
    exception
      when insufficient_privilege then
        raise notice '265: SKIPPED the client-role write - this role cannot act as authenticated here (%)', sqlerrm;
      when others then
        if sqlerrm like 'pool-265-client-write-unseen%' then
          raise notice '265: SKIPPED the client-role write - row security hid the pool from that role here';
        elsif sqlerrm not like 'CAMPAIGN_FIELD_PROTECTED%' then
          raise;
        end if;
    end;
    if (select status from public.campaigns where id = v_pay) <> 'open_to_mentors' then
      raise exception '265: the refused client write still moved the pool';
    end if;

    -- 3. Nobody accepts a pool they are in (defect 2).
    begin
      perform public.mentor_accept_campaign(v_pay, 'my own pool, as its partner');
      raise exception '265: the creator accepted their own pool';
    exception when others then
      if sqlerrm not like 'OWN_POOL%' then raise; end if;
    end;

    -- 4. Nobody accepts past the deadline; the sweep expires an open pool (defect 3).
    perform set_config('request.jwt.claim.sub', v_r::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r::text, 'role', 'authenticated')::text, true);
    begin
      perform public.mentor_accept_campaign(v_late, 'an outline for a pool past its date');
      raise exception '265: a partner accepted a pool past its deadline';
    exception when others then
      if sqlerrm not like 'POOL_DEADLINE_PASSED%' then raise; end if;
    end;
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    v_text := public.set_campaign_status_if(v_late, 'open_to_mentors', 'expired');
    if v_text <> 'expired' then
      raise exception '265: the service role could not expire an open pool past its deadline (got %)', v_text;
    end if;

    -- 5. With the flag off, an offer is refused and accepting is unchanged.
    perform set_config('request.jwt.claim.sub', v_r::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r::text, 'role', 'authenticated')::text, true);
    begin
      perform public.offer_to_teach_pool(v_choice, 'an offer while the switch is off');
      raise exception '265: an offer was taken with enablePoolPartnerChoice off';
    exception when others then
      if sqlerrm not like 'FEATURE_DISABLED%' then raise; end if;
    end;

    v_res := public.mentor_accept_campaign(v_pay, 'Part 1 diagnostic. Part 2 drills. Part 3 a full mock.');
    if (v_res->>'mentor_id')::uuid <> v_r then
      raise exception '265: the accepting partner was not recorded';
    end if;

    -- 6. Confirming: members' window, and the plan carried across (defects 5, 9).
    v_res := public.confirm_campaign_session(v_pay, now() + interval '7 days', 60, 'Asia/Kolkata', 'video');
    v_sess := (v_res->>'session_id')::uuid;
    if v_sess is null then raise exception '265: confirming produced no class'; end if;
    if abs(extract(epoch from ((v_res->>'members_pay_by')::timestamptz
                               - (now() + make_interval(hours => v_hours))))) > 1 then
      raise exception '265: confirm did not report the members'' window (got %)', v_res->>'members_pay_by';
    end if;
    select count(*) into v_n from public.session_participants p
     where p.session_id = v_sess and p.seat_status = 'reserved'
       and p.reserved_until = now() + make_interval(hours => v_hours);
    if v_n <> 2 then
      raise exception '265: % of 2 members got the members'' window instead of the checkout hold', v_n;
    end if;
    if public.seats_taken(v_sess) <> 2 or public.session_seats_left(v_sess) <> 0 then
      raise exception '265: during the members'' window the class is not full to everyone else';
    end if;
    if position('Plan agreed with the group: Part 1 diagnostic' in
                (select coalesce(description, '') from public.sessions where id = v_sess)) = 0 then
      raise exception '265: the agreed plan was dropped when the pool became a class';
    end if;
    if position('We want this taught.' in
                (select coalesce(description, '') from public.sessions where id = v_sess)) = 0 then
      raise exception '265: the pool''s own description was lost';
    end if;
    -- Once the window lapses the seats go back, whether or not a sweep ran (190).
    update public.session_participants set reserved_until = now() - interval '1 minute'
     where session_id = v_sess;
    if public.seats_taken(v_sess) <> 0 then
      raise exception '265: a lapsed members'' window still holds the seats';
    end if;

    -- 7. The payee follows the class (defect 6). Orders written as the owner;
    --    no gateway is involved and nothing survives the rollback.
    insert into public.payment_orders
      (session_id, learner_id, payer_user_id, mentor_id, amount_paise, platform_fee_paise, mentor_amount_paise, status)
    values (v_sess, v_c, v_c, v_r, 10000, 1000, 9000, 'paid_held') returning id into v_o1;
    insert into public.payment_orders
      (session_id, learner_id, payer_user_id, mentor_id, amount_paise, platform_fee_paise, mentor_amount_paise, status)
    values (v_sess, v_m, v_m, v_r, 10000, 1000, 9000, 'paid_held') returning id into v_o2;
    insert into public.payment_orders
      (session_id, learner_id, payer_user_id, mentor_id, amount_paise, platform_fee_paise, mentor_amount_paise, status)
    values (v_sess, v_s, v_s, v_r, 10000, 1000, 9000, 'released') returning id into v_o3;
    -- Money already released on v_o2: a payout row with no class attached,
    -- which 255's trigger exempts (255:358-360).
    insert into public.payouts (mentor_id, session_id, order_id, amount_paise, tranche, status)
    values (v_r, null, v_o2, 4500, 1, 'paid');

    update public.sessions set mentor_id = v_r2 where id = v_sess;

    if (select mentor_id from public.payment_orders where id = v_o1) <> v_r2 then
      raise exception '265: a held order with nothing released still pays the original partner';
    end if;
    if (select mentor_id from public.payment_orders where id = v_o2) <> v_r then
      raise exception '265: an order with money already released was re-pointed';
    end if;
    if (select mentor_id from public.payment_orders where id = v_o3) <> v_r then
      raise exception '265: a released order was re-pointed';
    end if;
    if (select mentor_id from public.campaigns where id = v_pay) <> v_r2 then
      raise exception '265: the pool still names the partner who handed over';
    end if;
    if not exists (select 1 from public.audit_log a
                    where a.action = 'payment_order.payee_repointed'
                      and a.entity_id = v_sess::text
                      and a.metadata->'orders_repointed' = to_jsonb(array[v_o1])) then
      raise exception '265: the re-pointing wrote no audit row';
    end if;

    -- 8. A partner withdraws from a pool class, on real Postgres (defect 4).
    v_res := public.mentor_accept_campaign(v_wd, 'the plan for the withdrawal pool');
    v_res := public.confirm_campaign_session(v_wd, now() + interval '14 days', 60, 'Asia/Kolkata', 'video');
    v_sess_wd := (v_res->>'session_id')::uuid;
    v_res := public.mentor_withdraw(v_sess_wd, 'a family emergency');
    if coalesce((v_res->>'pool_reopened')::boolean, false) is not true then
      raise exception '265: withdrawing did not report the pool reopened';
    end if;
    select status, mentor_id, mentor_outline, expires_at into v_row
      from public.campaigns where id = v_wd;
    if v_row.status <> 'open_to_mentors' or v_row.mentor_id is not null or v_row.mentor_outline is not null then
      raise exception '265: the pool did not survive its partner withdrawing (status %)', v_row.status;
    end if;
    if v_row.expires_at <> now() + interval '14 days' then
      raise exception '265: the reopened pool was not given time to be taken again (%)', v_row.expires_at;
    end if;
    if (select status from public.sessions where id = v_sess_wd) <> 'cancelled' then
      raise exception '265: the withdrawn class was not cancelled';
    end if;
    -- ...and it can be taken and scheduled again.
    perform set_config('request.jwt.claim.sub', v_r2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r2::text, 'role', 'authenticated')::text, true);
    v_res := public.mentor_accept_campaign(v_wd, 'a second partner''s plan for the same group');
    v_res := public.confirm_campaign_session(v_wd, now() + interval '21 days', 60, 'Asia/Kolkata', 'video');
    v_sess_wd2 := (v_res->>'session_id')::uuid;
    if v_sess_wd2 is null or v_sess_wd2 = v_sess_wd then
      raise exception '265: a reopened pool could not be scheduled again';
    end if;
    -- The reopen is ONLY the withdrawal: once the pool has a live class
    -- again, even the service role cannot hand it back.
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    begin
      update public.campaigns set status = 'open_to_mentors', mentor_id = null where id = v_wd;
      raise exception '265: an accepted pool reopened without a withdrawal';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    -- 9. The choice, with the flag on (rolled back with everything else).
    update public.feature_flags set rollout = 'all' where key = 'enablePoolPartnerChoice';
    if not public.pool_partner_choice_on() then
      raise exception '265: rollout all did not switch the pool choice on';
    end if;

    perform set_config('request.jwt.claim.sub', v_w::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_w::text, 'role', 'authenticated')::text, true);
    begin
      perform public.offer_to_teach_pool(v_choice, 'a plan for a track I do not hold');
      raise exception '265: a partner from another track offered';
    exception when others then
      if sqlerrm not like 'NOT_VERIFIED_IN_DOMAIN%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_c::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_c::text, 'role', 'authenticated')::text, true);
    begin
      perform public.offer_to_teach_pool(v_choice, 'teaching my own pool');
      raise exception '265: the creator offered to teach their own pool';
    exception when others then
      if sqlerrm not like 'OWN_POOL%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_r::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r::text, 'role', 'authenticated')::text, true);
    begin
      perform public.offer_to_teach_pool(v_choice, 'short');
      raise exception '265: a plan under ten characters was accepted';
    exception when others then
      if sqlerrm not like 'VALIDATION_FAILED%' then raise; end if;
    end;
    v_res := public.offer_to_teach_pool(v_choice, 'Week 1 basics, week 2 drills, week 3 a full mock.');
    v_offer_r := (v_res->>'offer_id')::uuid;
    begin
      perform public.offer_to_teach_pool(v_choice, 'a second live offer from the same partner');
      raise exception '265: one partner held two live offers on one pool';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;
    begin
      perform public.mentor_accept_campaign(v_choice, 'taking it first-come while the creator chooses');
      raise exception '265: a partner took the pool past its creator';
    exception when others then
      if sqlerrm not like 'CREATOR_CHOOSES_PARTNER%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_c::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_c::text, 'role', 'authenticated')::text, true);
    v_res := public.invite_partner_to_pool(v_choice, '@' || upper(v_r2_name));
    if (v_res->>'partner_id')::uuid <> v_r2 or (v_res->>'invited')::boolean is not true then
      raise exception '265: inviting a partner by username did not resolve them';
    end if;
    v_res := public.invite_partner_to_pool(v_choice, v_r2_name);
    if (v_res->>'invited')::boolean is not false then
      raise exception '265: inviting the same partner twice made two invitations';
    end if;
    begin
      perform public.invite_partner_to_pool(v_choice, v_s_name);
      raise exception '265: a learner with no partner role was invited to teach';
    exception when others then
      if sqlerrm not like 'PARTNER_NOT_ELIGIBLE%' then raise; end if;
    end;
    begin
      perform public.invite_partner_to_pool(v_choice, 'p265-nobody-' || substr(md5(random()::text), 1, 8));
      raise exception '265: an unknown username was invited';
    exception when others then
      if sqlerrm not like 'NOT_FOUND%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_m::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_m::text, 'role', 'authenticated')::text, true);
    begin
      perform public.invite_partner_to_pool(v_choice, v_r2_name);
      raise exception '265: a member who did not start the pool invited a partner';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;
    begin
      perform public.choose_pool_partner(v_offer_r);
      raise exception '265: a member who did not start the pool chose its partner';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    -- The invited partner offers, withdraws, and offers again.
    perform set_config('request.jwt.claim.sub', v_r2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r2::text, 'role', 'authenticated')::text, true);
    v_res := public.offer_to_teach_pool(v_choice, 'An invited plan: two parts, then a review.');
    if (v_res->>'invited')::boolean is not true then
      raise exception '265: an invited partner''s offer was not marked invited';
    end if;
    v_res := public.withdraw_pool_offer((v_res->>'offer_id')::uuid);
    if v_res->>'status' <> 'withdrawn' then
      raise exception '265: withdrawing an offer did not withdraw it';
    end if;
    v_res := public.offer_to_teach_pool(v_choice, 'A second invited plan, after thinking again.');
    v_offer_r2 := (v_res->>'offer_id')::uuid;

    -- Who sees the offers: the creator, all; a partner, their own; a stranger, none.
    v_res := public.pool_partner_view(v_choice);
    if json_array_length(v_res->'offers') <> 0 or (v_res->'myOffer'->>'id')::uuid <> v_offer_r2 then
      raise exception '265: a partner saw someone else''s offer, or not their own';
    end if;
    perform set_config('request.jwt.claim.sub', v_s::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_s::text, 'role', 'authenticated')::text, true);
    v_res := public.pool_partner_view(v_choice);
    if json_array_length(v_res->'offers') <> 0 or json_array_length(v_res->'invites') <> 0 then
      raise exception '265: a stranger read a pool''s offers';
    end if;
    perform set_config('request.jwt.claim.sub', v_c::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_c::text, 'role', 'authenticated')::text, true);
    v_res := public.pool_partner_view(v_choice);
    if json_array_length(v_res->'offers') <> 2 or (v_res->>'canChoose')::boolean is not true then
      raise exception '265: the creator does not see both open offers (saw %)', json_array_length(v_res->'offers');
    end if;

    -- The creator chooses.
    v_res := public.choose_pool_partner(v_offer_r);
    select status, mentor_id, mentor_outline into v_row from public.campaigns where id = v_choice;
    if v_row.status <> 'mentor_accepted' or v_row.mentor_id <> v_r
       or v_row.mentor_outline <> 'Week 1 basics, week 2 drills, week 3 a full mock.' then
      raise exception '265: choosing did not make the same transition accepting makes';
    end if;
    if (select status from public.campaign_partner_offers where id = v_offer_r2) <> 'closed' then
      raise exception '265: the other offer was left open after the choice';
    end if;
    if json_array_length(v_res->'closed') <> 1 then
      raise exception '265: choosing did not report the closed offer';
    end if;
    begin
      perform public.choose_pool_partner(v_offer_r2);
      raise exception '265: a second partner was chosen for a pool already taken';
    exception when others then
      if sqlerrm not like 'CAMPAIGN_CLOSED%' then raise; end if;
    end;
    begin
      perform public.choose_pool_partner(v_offer_late);
      raise exception '265: a partner was chosen after the deadline';
    exception when others then
      if sqlerrm not like 'POOL_DEADLINE_PASSED%' then raise; end if;
    end;
    perform set_config('request.jwt.claim.sub', v_r2::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_r2::text, 'role', 'authenticated')::text, true);
    begin
      perform public.withdraw_pool_offer(v_offer_r2);
      raise exception '265: a closed offer was withdrawn';
    exception when others then
      if sqlerrm not like 'CONFLICT%' then raise; end if;
    end;

    if (select count(*) from public.audit_log a
         where a.entity_id = v_choice::text
           and a.action in ('campaign.offer_made', 'campaign.offer_withdrawn',
                            'campaign.partner_invited', 'campaign.partner_chosen')) <> 6 then
      -- Three offers (one partner, then the invited one twice), one
      -- withdrawal, one invitation, one choice. The refused attempts and the
      -- repeated invitation write nothing.
      raise exception '265: the choice did not leave one audit row per invite, offer, withdrawal and choice';
    end if;

    -- 10. Structure: the triggers exist, and the two that read current_user
    --     are not SECURITY DEFINER (256's rule).
    if exists (select 1 from pg_proc
                where pronamespace = 'public'::regnamespace
                  and proname in ('refuse_direct_campaign_state_writes', 'stamp_reservation_deadline')
                  and prosecdef) then
      raise exception '265: a trigger that reads current_user is SECURITY DEFINER, so it would see its owner';
    end if;
    if not exists (select 1 from pg_trigger
                    where tgrelid = 'public.campaigns'::regclass
                      and tgname = 'trg_a_campaign_state_is_rpc_only' and tgenabled <> 'D') then
      raise exception '265: the campaign direct-write trigger is missing or disabled';
    end if;

    raise exception 'pool-265-probe-rollback';
  exception when others then
    if sqlerrm like 'pool-265-probe-rollback%' then
      raise notice '265: status door, direct writes, own pool, deadline, members'' window, plan, payee, withdrawal and the choice all ran - refused and allowed - and were rolled back';
    elsif sqlerrm like 'pool-265-probe-skip%' then
      raise notice '265: probe SKIPPED - %', sqlerrm;
    elsif v_stage = 'arrange' then
      raise notice '265: probe SKIPPED - could not arrange a fixture (%)', sqlerrm;
    elsif sqlerrm like '265:%' then
      raise;
    else
      raise exception '265: a pool function is not callable: % (%)', sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- The rollback took. Asserted, not assumed: the probe inserted pools,
-- credentials, orders, a payout and offers.
do $$
begin
  if exists (select 1 from public.campaigns where title like '265 probe pool%') then
    raise exception '265: the probe did not roll back - fabricated pools survive';
  end if;
  if exists (select 1 from public.mentor_credentials where verified_title = '265 probe qualifier') then
    raise exception '265: the probe did not roll back - fabricated credentials survive';
  end if;
  if exists (select 1 from public.campaign_partner_offers) then
    raise exception '265: the probe did not roll back - offers survive on a table this migration created';
  end if;
end $$;
