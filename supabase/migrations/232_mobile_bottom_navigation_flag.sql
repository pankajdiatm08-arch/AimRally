-- ═══════════════════════════════════════════════════════════════════════
--  232 — A BOTTOM NAVIGATION BAR FOR LEARNERS ON PHONES (THE SWITCH)
-- ═══════════════════════════════════════════════════════════════════════
--
--  Four quick links in a bar fixed to the bottom of the screen below the
--  `sm` breakpoint (640px): Home, Discover, Search and Your learning — the
--  destinations and the words the header already uses. The bar is its own
--  client component, `src/components/navigation/MobileBottomNav.tsx`, and
--  the root layout mounts it only when ALL of these hold
--  (`showMobileBottomNav` in `src/components/navigation/bottomNav.ts`):
--
--    · `enableMobileBottomNav` resolves on for the request;
--    · somebody is signed in;
--    · their ACTIVE role is learner.
--
--  With the flag off nothing is mounted, so every page renders exactly as
--  it did before this migration.
--
--  Nothing in Postgres reads this flag, and this file creates no table,
--  function, policy or grant. It exists so the switch lives where every
--  other switch lives and can be turned on at runtime without a deploy.
--
--  ── THE FLAG ──────────────────────────────────────────────────────────
--
--  Ships OFF: `rollout = 'none'` is the off switch. `enabled` is derived
--  from it by `sync_flag_rollout` (125) and anything written to it is
--  discarded (177), so it is not written here at all.
--
--  The audiences are stated, not left to inherit by accident:
--
--    learner_enabled    NULL   follows the master — learners get the bar
--                              the moment an admin sets rollout 'all';
--    mentor_enabled     false  partners never: their home is /mentor and
--                              none of the four links is theirs;
--    anonymous_enabled  false  signed-out visitors never.
--
--  The layout ALSO requires a signed-in learner, so an audience widened by
--  mistake still shows the bar to nobody else. Staff resolve flags through
--  the `else -> enabled` branch and would read it on; the role check in
--  the layout is what keeps the bar off an admin's screen.
--
--  `is_connected = true` because the root layout reads it; `verify:flags`
--  fails the build when a connected flag has no reader.
--
--  Category `growth`: feature_flags_category_check (034) has no navigation
--  or interface category, and `growth` is the group the flag console
--  shows as "Discovery & growth" — which is what three of the four links
--  are.
-- ═══════════════════════════════════════════════════════════════════════
insert into public.feature_flags (
  key, label, description, category, risk_level, lifecycle,
  rollout, learner_enabled, mentor_enabled, anonymous_enabled,
  is_guardrail, is_connected, parent_key
) values (
  'enableMobileBottomNav',
  'Mobile bottom navigation',
  'Show signed-in learners four quick links - Home, Discover, Search and Your learning - in a bar fixed to the bottom of the screen on phones. Hidden from 640px wide up, while a text field has focus, and for partners, staff and signed-out visitors. Off renders every page exactly as before.',
  'growth', 'low', 'beta',
  'none', null, false, false,
  false, true, null
)
on conflict (key) do update set
  label = excluded.label,
  description = excluded.description,
  category = excluded.category,
  risk_level = excluded.risk_level,
  lifecycle = excluded.lifecycle,
  learner_enabled = null,
  mentor_enabled = false,
  anonymous_enabled = false,
  is_guardrail = false,
  is_connected = true,
  parent_key = null,
  rollout = 'none';

-- ═══════════════════════════════════════════════════════════════════════
--  ASSERTED IN THE CHAIN: the row ships in the shape declared above.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enableMobileBottomNav';
  if not found then
    raise exception '232: enableMobileBottomNav was not created';
  end if;
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '232: enableMobileBottomNav must ship off (rollout=%, enabled=%)', v_flag.rollout, v_flag.enabled;
  end if;
  if v_flag.learner_enabled is not null then
    raise exception '232: learners must FOLLOW the master, not be pinned (learner_enabled=%)', v_flag.learner_enabled;
  end if;
  if v_flag.mentor_enabled is not false or v_flag.anonymous_enabled is not false then
    raise exception '232: partners and signed-out visitors must be explicitly off (mentor=%, anonymous=%)',
      v_flag.mentor_enabled, v_flag.anonymous_enabled;
  end if;
  if v_flag.is_connected is not true or v_flag.is_guardrail is not false or v_flag.parent_key is not null then
    raise exception '232: enableMobileBottomNav must be connected, not a guardrail, and have no parent';
  end if;
  if v_flag.category <> 'growth' or v_flag.risk_level <> 'low' or v_flag.lifecycle <> 'beta' then
    raise exception '232: enableMobileBottomNav metadata is not as declared (%, %, %)',
      v_flag.category, v_flag.risk_level, v_flag.lifecycle;
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROVE IT. A ROW IN THE RIGHT SHAPE IS NOT A FLAG THAT RESOLVES RIGHT.
--
--  One block, one savepoint, one rollback (214's lesson: two adjacent
--  blocks commit the first). It turns the master on, then asks the real
--  resolver (169) what a signed-out visitor and a learner each read:
--
--    · signed out  -> off, because anonymous_enabled is an explicit false;
--    · a learner   -> ON, because NULL follows the master. This is the half
--                     a pinned `false` would silently break: the switch
--                     would turn on and reach nobody.
--
--  The learner needs a person, built from scratch and rolled back with
--  everything else. A database where that cannot be arranged reports the
--  learner half as SKIPPED out loud rather than passing it.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_learner uuid := gen_random_uuid();
  v_on      boolean;
  v_stage   text := 'master';
begin
  begin
    update public.feature_flags set rollout = 'all' where key = 'enableMobileBottomNav';
    if (select f.enabled from public.feature_flags f where f.key = 'enableMobileBottomNav') is not true then
      raise exception '232: rollout ''all'' must derive enabled = true (125)';
    end if;

    -- ── Signed out ───────────────────────────────────────────────────
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    select r.enabled into v_on
      from public.feature_flags_for_current_user(null) r
     where r.key = 'enableMobileBottomNav';
    if v_on is not false then
      raise exception '232: a signed-out visitor must read the bar OFF with the master on, got %', v_on;
    end if;

    -- ── A learner ────────────────────────────────────────────────────
    v_stage := 'arrange';
    insert into auth.users (id) values (v_learner);
    insert into public.profiles (id, full_name) values (v_learner, 'Bottom nav probe learner')
      on conflict (id) do nothing;
    insert into public.role_memberships (user_id, role, status) values (v_learner, 'learner', 'active')
      on conflict (user_id, role) do nothing;

    v_stage := 'act';
    perform set_config('request.jwt.claim.sub', v_learner::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_learner::text, 'role', 'authenticated')::text, true);
    select r.enabled into v_on
      from public.feature_flags_for_current_user('learner') r
     where r.key = 'enableMobileBottomNav';
    if v_on is not true then
      raise exception '232: a learner must follow the master ON, got %', v_on;
    end if;

    raise exception 'bottom-nav-probe-rollback';
  exception when others then
    if sqlerrm like 'bottom-nav-probe-rollback%' then
      raise notice '232: enableMobileBottomNav resolved as declared with the master on, and was rolled back';
    elsif v_stage = 'arrange' then
      raise notice '232: learner half SKIPPED - could not arrange a learner (%)', sqlerrm;
    elsif sqlerrm like '232:%' then
      raise;
    else
      raise exception '232: resolving enableMobileBottomNav failed at %: % (%)', v_stage, sqlerrm, sqlstate;
    end if;
  end;
end $$;

-- And the rollback really happened: the switch is off and nobody was left.
do $$
declare
  v_flag public.feature_flags%rowtype;
begin
  select * into v_flag from public.feature_flags where key = 'enableMobileBottomNav';
  if v_flag.rollout <> 'none' or v_flag.enabled is not false then
    raise exception '232: the probe did not roll back - enableMobileBottomNav is on (rollout=%)', v_flag.rollout;
  end if;
  if exists (select 1 from public.profiles p where p.full_name = 'Bottom nav probe learner') then
    raise exception '232: the probe left its learner behind - the rollback did not take';
  end if;
end $$;
