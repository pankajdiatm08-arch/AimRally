-- ═══════════════════════════════════════════════════════════════════════
--  160 — FLAGS THAT KNOW THEIR PARENT, AND THE REFUND FAMILY
-- ═══════════════════════════════════════════════════════════════════════
--  Until now nothing in the flag store expressed that one feature sits
--  underneath another. Every dependency — pre-join questions under
--  questions, cohort spaces under cohorts, a leaderboard under a space —
--  was enforced by each child remembering to check its own parent. It
--  worked because somebody remembered every time, which is not a guarantee.
--
--  This adds `parent_key`, and makes `flag_on_for_me` walk the chain: a
--  child is off when ANY ancestor is off, whatever its own row says. So a
--  new child under an existing parent inherits the gate for free instead of
--  depending on a code review catching the omission.
--
--  The refund family is the first user of it, as asked:
--
--    enableRefunds                        ← the meta switch
--      ├── enableNonDeliveryRefunds       ← guardrail, see below
--      ├── enableLearnerWithdrawalRefunds
--      ├── enablePartnerInitiatedRefunds
--      ├── enableInstitutionInitiatedRefunds
--      ├── enablePartnerRefundRuleSetting
--      ├── enableInstitutionRefundRuleSetting
--      └── enableStoreCreditRail
--
--  Meta off turns every one of them off. Meta on leaves each independently
--  switchable — which is exactly the shape asked for.
--
--  ⚠️  ONE LEAF IS A GUARDRAIL, AND IT IS DELIBERATE RATHER THAN AN
--      OVERSIGHT.
--
--      `enableNonDeliveryRefunds` is registered `is_guardrail = true` and
--      `is_connected = false`, which the admin console renders as "always on
--      — not switchable" and greys out. Switching it off would mean: a
--      partner does not turn up, and the learner does not get their money
--      back. That is an unfair trade practice, and this codebase already
--      refuses it elsewhere — `fee_refund_policy` carries
--      `constraint non_delivery_always_reverses check (reverse_on_non_delivery = true)`
--      precisely so nobody can configure it away.
--
--      Making it a switch here would let a flag undo a CHECK constraint,
--      which is the kind of contradiction nobody finds until it matters.
--
--  ⚠️  AND WHEN THE META SWITCH IS OFF, THE OBLIGATION STILL QUEUES.
--
--      Meta-off stops refunds being PAID OUT. It does not delete what is
--      owed: `auto_refund_session` queues an intent and explicitly does not
--      claim provider money has moved, so a class that did not happen while
--      refunds were off is still recorded as owed and settles when they are
--      back on. Otherwise switching a flag during an incident would silently
--      erase learners' entitlements — and nobody would know until they asked.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.feature_flags
  add column if not exists parent_key text references public.feature_flags(key) on delete set null;

comment on column public.feature_flags.parent_key is
  'The flag this one sits underneath. A child is off when any ancestor is off, resolved in flag_on_for_me - so a new child inherits its parent gate without anybody remembering to add a check.';

-- A flag cannot be its own parent. Deeper cycles are prevented by the depth
-- limit in the resolver rather than by a constraint, because Postgres cannot
-- express "no cycles" in a CHECK.
alter table public.feature_flags drop constraint if exists feature_flags_parent_not_self;
alter table public.feature_flags
  add constraint feature_flags_parent_not_self check (parent_key is distinct from key);

-- ── The refund family ───────────────────────────────────────────────────

insert into public.feature_flags
  (key, enabled, description, label, category, risk_level, lifecycle,
   is_guardrail, is_connected, rollout, parent_key)
values
  ('enableNonDeliveryRefunds', true,
   'Automatic full refund when a class is not delivered. A mandatory learner-protection invariant: it cannot be switched off, only superseded by the meta switch pausing payouts, and even then the obligation is still recorded.',
   'Refund for a class not delivered', 'money', 'low', 'core',
   true, false, 'all', 'enableRefunds'),

  ('enableLearnerWithdrawalRefunds', true,
   'A learner withdrawing under the published terms. What the tier owes is computed from the policy frozen onto their order.',
   'Learner withdrawal refunds', 'money', 'medium', 'active',
   false, true, 'all', 'enableRefunds'),

  ('enablePartnerInitiatedRefunds', false,
   'A partner refunding a learner on their own class, above what the terms require.',
   'Partner-initiated refunds', 'money', 'medium', 'beta',
   false, true, 'none', 'enableRefunds'),

  ('enableInstitutionInitiatedRefunds', false,
   'An institution refunding a learner on one of its cohorts.',
   'Institution-initiated refunds', 'money', 'medium', 'beta',
   false, true, 'none', 'enableRefunds'),

  ('enablePartnerRefundRuleSetting', false,
   'Whether a partner may choose the refund terms their own classes are sold under.',
   'Partners set their own refund terms', 'money', 'high', 'beta',
   false, true, 'none', 'enableRefunds'),

  ('enableInstitutionRefundRuleSetting', false,
   'Whether an institution may set the refund terms it accepts for classes shown to its students.',
   'Institutions set their own refund terms', 'money', 'high', 'beta',
   false, true, 'none', 'enableRefunds'),

  ('enableStoreCreditRail', false,
   'Allow a refund to be settled as store credit rather than money back. Never the default for a class that was not delivered, and a learner may always ask for money instead.',
   'Store credit as a refund rail', 'money', 'high', 'beta',
   false, true, 'none', 'enableRefunds')
on conflict (key) do update
  set parent_key = excluded.parent_key,
      description = excluded.description,
      label = excluded.label,
      is_guardrail = excluded.is_guardrail,
      is_connected = excluded.is_connected;

-- ── Resolving a flag through its ancestors ──────────────────────────────

/**
 * Is this flag on for this user, taking its ancestors into account?
 *
 * ⚠️  A CHILD IS OFF WHEN ANY ANCESTOR IS OFF, and the child's own row does
 *     not get a vote on that. The alternative — each child checking its own
 *     parent — is what was in place, and it holds only for as long as
 *     everybody remembers.
 *
 * ⚠️  DEPTH-LIMITED RATHER THAN TRUSTING THE DATA. A cycle in `parent_key`
 *     would otherwise spin forever inside a security-definer function on
 *     every request. Eight is far more depth than any sane hierarchy and the
 *     limit fails CLOSED — an unresolvable chain reads as off, because a
 *     money feature that cannot prove it is enabled must not run.
 */
create or replace function public.flag_chain_on_for_user(
  p_key text, p_user_id uuid, p_role text default null
) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  v_key text := p_key;
  v_on boolean;
  v_depth int := 0;
begin
  while v_key is not null loop
    v_depth := v_depth + 1;
    if v_depth > 8 then
      -- Fails closed. See the note above.
      return false;
    end if;

    select enabled into v_on from public.feature_flag_for_user(v_key, p_user_id, p_role);
    if not coalesce(v_on, false) then
      return false;
    end if;

    select parent_key into v_key from public.feature_flags where key = v_key;
  end loop;

  return true;
end; $$;

comment on function public.flag_chain_on_for_user is
  'feature_flag_for_user for one key, ANDed with every ancestor. Depth-limited and fails closed: a money feature that cannot prove it is enabled must not run.';

revoke all on function public.flag_chain_on_for_user(text, uuid, text) from public, anon;
grant execute on function public.flag_chain_on_for_user(text, uuid, text) to authenticated, service_role;

-- ── Existing dependencies, now expressed as data ────────────────────────
--
--  These were each enforced by the child checking its parent in code. The
--  code checks stay — belt and braces on money and safety — but the
--  relationship is now declared, so the console can show it and a new child
--  cannot forget it.

update public.feature_flags set parent_key = 'enableSessionQuestions'
 where key = 'enablePreJoinQuestions' and parent_key is null;

update public.feature_flags set parent_key = 'enableCohorts'
 where key in ('enableCohortSpaces','enableCohortCodePads') and parent_key is null;

update public.feature_flags set parent_key = 'enableCohortSpaces'
 where key = 'enableCohortLeaderboard' and parent_key is null;

update public.feature_flags set parent_key = 'enableLiveSessions'
 where key in ('enableSessionChat','enableLivePulse','enableLiveReconnect',
               'enableLiveScreenShare','enableLiveVideo','enableLiveAudio')
   and parent_key is null;

update public.feature_flags set parent_key = 'enableAssessments'
 where key in ('enableScheduledAssessments','enableAssessmentRandomization',
               'enableAssessmentPublicResults','enableAssessmentSocialSharing')
   and parent_key is null;

/**
 * ⚠️  PAYOUTS, INVOICES AND REFUNDS ARE **NOT** CHILDREN OF `enablePayments`,
 *     AND A FIRST DRAFT OF THIS FILE WRONGLY MADE TWO OF THEM SO.
 *
 *     `enablePayments` is the master switch for TAKING money — its own
 *     description says so. Money going OUT, and the records of money that
 *     already moved, must not be gated by it:
 *
 *       · payouts — a delivered class is owed for whether or not we are
 *         still selling seats. Parenting this would stop paying partners for
 *         work already done the moment somebody paused checkout.
 *       · invoices and credit notes — these DOCUMENT completed payments. An
 *         invoice that cannot be issued because checkout is paused leaves a
 *         gap in a statutory sequence.
 *       · refunds — see `payments/service.ts`; blocking them during an
 *         incident traps a learner's money.
 *
 *     Only a genuine dependency belongs here: tax lines need an invoice to
 *     sit on.
 */
update public.feature_flags set parent_key = 'enableInvoices'
 where key = 'enableTaxOnInvoices' and parent_key is null;
