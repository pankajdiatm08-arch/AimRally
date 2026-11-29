-- ═══════════════════════════════════════════════════════════════════════
--  039 — TURNING A FLAG ON HAD NO EFFECT
--
--  ⚠️  THE WORST BUG FOUND IN THIS PROJECT SO FAR, AND IT WAS SILENT.
--
--      034 added per-audience switches and backfilled them:
--
--          learner_enabled = coalesce(learner_enabled, enabled)
--
--      then made all three NOT NULL DEFAULT FALSE. That froze every
--      audience at whatever the master switch happened to be WHEN THE
--      MIGRATION RAN.
--
--      `admin_set_flag` only ever updates `enabled`. So for any flag that
--      shipped OFF — which is every payment flag, by design —
--      `learner_enabled`, `mentor_enabled` and `anonymous_enabled` were all
--      permanently false, and `feature_flags_for_current_user` resolves a
--      signed-in learner to `learner_enabled`.
--
--      An admin therefore opened /admin/flags, turned `enablePayments` on,
--      got a 200, saw an audit row written, saw `enabled = true` in the
--      table — AND NOTHING CHANGED FOR ANY USER. Every one of
--      enablePayments, enableEscrow, enablePayouts, enableInvoices,
--      enableRefunds, enableDisputes, enableChargebacks, enableTaxOnInvoices,
--      enableReconciliation, enableVolumeTiers and enableCoTeaching was
--      unswitchable-on. The entire monetisation path was unreachable through
--      the mechanism built to reach it.
--
--      Found by smoke-testing co-teaching: the flag read `true` on disk and
--      the API still answered `FEATURE_DISABLED`.
--
--  THE FIX IS THE SEMANTICS 034 ALREADY DOCUMENTED. "Master → user override
--  → role" only holds if an unset audience FOLLOWS the master. So NULL means
--  follow, and only an explicit `admin_set_flag_audience` call pins an
--  audience away from it.
--
--  The backfill is undone where it cannot have been deliberate: an audience
--  equal to the master is indistinguishable from "never set", and setting it
--  to NULL changes nothing today while letting it track the master tomorrow.
--  An audience that DIFFERS from the master was chosen by somebody, and is
--  left exactly as it is.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.feature_flags
  alter column learner_enabled drop not null,
  alter column mentor_enabled drop not null,
  alter column anonymous_enabled drop not null,
  alter column learner_enabled drop default,
  alter column mentor_enabled drop default,
  alter column anonymous_enabled drop default;

comment on column public.feature_flags.learner_enabled is
  'NULL means follow the master switch. Only set explicitly to pin this audience away from it.';
comment on column public.feature_flags.mentor_enabled is
  'NULL means follow the master switch.';
comment on column public.feature_flags.anonymous_enabled is
  'NULL means follow the master switch.';

-- Undo 034's backfill wherever it is indistinguishable from "never set".
-- A value that differs from the master was a decision, and survives.
update public.feature_flags
   set learner_enabled = case when learner_enabled = enabled then null else learner_enabled end,
       mentor_enabled = case when mentor_enabled = enabled then null else mentor_enabled end,
       anonymous_enabled = case when anonymous_enabled = enabled then null else anonymous_enabled end;

/**
 * Re-declared with the audience columns COALESCED to the master.
 *
 * The evaluation order is unchanged and still fails in one direction only:
 * `not f.enabled` is the first branch, so the emergency stop remains an
 * emergency stop. What changes is that an audience nobody has pinned now
 * tracks the master instead of being stuck at whatever it was on the day 034
 * ran.
 */
create or replace function public.feature_flags_for_current_user(p_role text default null)
returns table (key text, enabled boolean, source text)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is not null then
    if p_role in ('learner','mentor','admin') and exists (
      select 1 from public.role_memberships
      where user_id = v_uid and role = p_role and status = 'active'
    ) then
      v_role := p_role;
    else
      select p.active_role into v_role from public.profiles p
      where p.id = v_uid and exists (
        select 1 from public.role_memberships r
        where r.user_id = p.id and r.role = p.active_role and r.status = 'active'
      );
      if v_role is null then
        select r.role into v_role from public.role_memberships r
        where r.user_id = v_uid and r.status = 'active'
        order by case r.role when 'learner' then 1 when 'mentor' then 2 else 3 end
        limit 1;
      end if;
    end if;
  end if;

  return query
  select f.key,
    case
      -- ⚠️  MASTER FIRST, ALWAYS. This branch can only answer "off".
      when not f.enabled then false
      when o.user_id is not null then o.enabled
      -- coalesce: an unpinned audience follows the master.
      when v_uid is null then coalesce(f.anonymous_enabled, f.enabled)
      when v_role = 'learner' then coalesce(f.learner_enabled, f.enabled)
      when v_role = 'mentor' then coalesce(f.mentor_enabled, f.enabled)
      else f.enabled
    end,
    case
      when not f.enabled then 'master_off'
      when o.user_id is not null then 'user_override'
      -- The source names the LAYER THAT DECIDED, so an audience that is
      -- merely following the master reads as 'master' rather than implying
      -- somebody chose it.
      when v_uid is null then
        case when f.anonymous_enabled is null then 'master' else 'anonymous' end
      when v_role = 'learner' then
        case when f.learner_enabled is null then 'master' else 'learner' end
      when v_role = 'mentor' then
        case when f.mentor_enabled is null then 'master' else 'mentor' end
      else 'master'
    end
  from public.feature_flags f
  left join public.feature_flag_user_overrides o
    on o.flag_key = f.key and o.user_id = v_uid
  order by f.key;
end;
$$;

-- ⚠️  `admin_set_flag_audience` IS DELIBERATELY LEFT AS 034 WROTE IT.
--
--     The tempting change is "setting an audience to the master's current
--     value unpins it", so NULL can be got back to. It is wrong: pinning
--     learners to false while the master is already false is a
--     FORWARD-LOOKING instruction — hold this audience back when the master
--     comes on — and collapsing it to NULL erases exactly that intent. A
--     test caught it doing so.
--
--     So the three states are: NULL is "never set, follow the master",
--     true/false is a pin stored as given. There is no unpin action, and
--     inventing one is not needed to fix this bug.
--
--     The consequence is that the UPDATE above cannot distinguish a pin that
--     happens to equal the master from 034's backfill. It nulls both. That is
--     acceptable and worth stating plainly: 034 has never been applied to any
--     database, so in practice every such row IS the backfill.
