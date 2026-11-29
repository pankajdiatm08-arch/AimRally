-- ═══════════════════════════════════════════════════════════════════════
--  157 — WHOSE POLICY, AND WHO MAY REFUND
-- ═══════════════════════════════════════════════════════════════════════
--  Two gaps, both measured rather than assumed:
--
--    1. A refund could be initiated ONLY by the payer or by platform staff.
--       A mentor who cancels, or a college whose student is in hospital,
--       had no way to put it right — they had to ask us. Four unrelated
--       personas were correctly refused 403, and so was the mentor.
--
--    2. Refund tiers could be constrained per PLATFORM (settings) and per
--       MENTOR (user_policy_overrides), but not per INSTITUTION. A college
--       with a published fee policy could not hold classes sold to its own
--       students to it.
--
--  ⚠️  NOTHING HERE TOUCHES WHAT WAS ALREADY SOLD. `order_refund_policy` is
--      immutable, enforced by a trigger that raises `POLICY_FROZEN`, and it
--      stays that way. An institution's policy constrains what may be
--      ATTACHED to its cohorts from now on; it never revises a learner's
--      existing terms. A policy that could reach backwards would be worth
--      less than no policy, because nobody could rely on what they agreed.
--
--  ⚠️  A REFUND IS NEVER A SETTLEMENT OF SOMEBODY ELSE'S CLAIM. A mentor or
--      an institution refunding part of an order does NOT extinguish the
--      learner's right to claim what the policy owes them — `compute_refund`
--      quotes against the remaining balance, so a partial goodwill refund
--      composes with a later policy claim instead of capping it. That is
--      why no minimum is imposed on a mentor-initiated amount: a token
--      refund cannot be used to make an order look settled.
-- ═══════════════════════════════════════════════════════════════════════

-- ── An institution's own refund policy ──────────────────────────────────

create table public.institution_refund_policy (
  institution_id uuid primary key references public.institutions(id) on delete cascade,

  -- Which tiers a class may be sold under to reach this institution's
  -- students. A subset of the platform's allowed tiers; the platform can
  -- always be stricter than an institution, never laxer.
  allowed_tiers  text[] not null check (array_length(allowed_tiers, 1) >= 1),

  -- Optional: the tier a college REQUIRES, when "any of these" is not good
  -- enough for their published fee rules.
  required_tier  text check (required_tier in ('flexible','standard','strict')),

  set_by         uuid not null references public.profiles(id),
  -- Same bar as an admin override: this constrains other people's classes.
  reason         text not null check (length(trim(reason)) >= 10),

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint institution_required_tier_is_allowed
    check (required_tier is null or required_tier = any (allowed_tiers))
);

comment on table public.institution_refund_policy is
  'What refund terms an institution will accept for classes shown to its cohorts. Applies at attach time and never retroactively - order_refund_policy stays immutable.';

create trigger trg_touch_institution_refund_policy
  before update on public.institution_refund_policy
  for each row execute function public.touch_updated_at();

alter table public.institution_refund_policy enable row level security;

-- Readable by anybody who administers a cohort of the institution: a
-- coordinator needs to know which tiers they may accept.
drop policy if exists institution_refund_policy_read on public.institution_refund_policy;
create policy institution_refund_policy_read on public.institution_refund_policy
  for select using (public.is_institution_admin(institution_id));

/**
 * Owner-only, like every other institution-wide setting. A batch
 * coordinator runs their batch; they do not set the college's fee terms.
 */
create or replace function public.set_institution_refund_policy(
  p_institution_id uuid,
  p_allowed_tiers  text[],
  p_required_tier  text,
  p_reason         text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_platform text[];
  v_tier text;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if not exists (select 1 from public.institutions where id = p_institution_id) then
    raise exception 'NOT_FOUND';
  end if;
  if not public.is_institution_owner(p_institution_id) then
    raise exception 'FORBIDDEN: only an owner sets the institution refund policy';
  end if;
  if p_allowed_tiers is null or array_length(p_allowed_tiers, 1) is null then
    raise exception 'VALIDATION_FAILED: choose at least one tier';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then
    raise exception 'REASON_REQUIRED: say why, in at least ten characters';
  end if;

  -- An institution may narrow the platform's list, never widen it. Without
  -- this, a college could offer a tier the platform has withdrawn.
  select allowed_tiers into v_platform from public.refund_policy_settings where id;
  foreach v_tier in array p_allowed_tiers loop
    if not (v_tier = any (v_platform)) then
      raise exception 'VALIDATION_FAILED: % is not offered by the platform', v_tier;
    end if;
  end loop;

  insert into public.institution_refund_policy
    (institution_id, allowed_tiers, required_tier, set_by, reason)
  values
    (p_institution_id, p_allowed_tiers, nullif(trim(coalesce(p_required_tier,'')),''), v_uid, trim(p_reason))
  on conflict (institution_id) do update
     set allowed_tiers = excluded.allowed_tiers,
         required_tier = excluded.required_tier,
         set_by        = excluded.set_by,
         reason        = excluded.reason,
         updated_at    = now();

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'institution.refund_policy_set', 'institution', p_institution_id, trim(p_reason),
          jsonb_build_object('allowedTiers', p_allowed_tiers, 'requiredTier', p_required_tier));
end; $$;

/**
 * Does this class meet the institution's terms?
 *
 * Returns true when the institution has set no policy — silence is not a
 * refusal, and a college that has never opened the setting should not find
 * its cohorts unable to accept anything.
 */
create or replace function public.session_meets_institution_policy(
  p_session_id uuid, p_institution_id uuid
) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when not exists (
      select 1 from public.institution_refund_policy where institution_id = p_institution_id
    ) then true
    else exists (
      select 1
        from public.institution_refund_policy p
        left join public.session_refund_policy s on s.session_id = p_session_id
       where p.institution_id = p_institution_id
         -- A class with no explicit tier is sold under the platform default.
         and coalesce(s.tier, (select default_tier from public.refund_policy_settings where id))
             = any (p.allowed_tiers)
         and (p.required_tier is null
              or coalesce(s.tier, (select default_tier from public.refund_policy_settings where id))
                 = p.required_tier)
    )
  end;
$$;

-- ── Who may initiate a refund ───────────────────────────────────────────

alter table public.refunds
  add column if not exists initiated_as text
    check (initiated_as in ('payer','mentor','institution','staff','automatic'));

/**
 * Two new reason codes, and they are genuinely new REASONS rather than a new
 * initiator wearing an old label.
 *
 * ⚠️  `admin_discretion` WOULD HAVE BEEN A LIE. The existing vocabulary is
 *     "policy_withdrawal = the learner chose not to come; non_delivery = it
 *     did not happen" — 022's own comment says the distinction "matters
 *     legally and it is the first thing anyone asks about a refund". Filing
 *     a mentor's voluntary refund as staff discretion would misstate who
 *     decided, in the one field that exists to answer that question.
 *
 *     The check lives in TWO places — the column constraint here and the
 *     guard inside `queue_refund_intent_internal` — and both have to be
 *     widened or the intent is refused before it reaches the column. The
 *     mock had the same pair; missing one of them is exactly how these
 *     first failed.
 */
alter table public.refunds drop constraint if exists refunds_reason_code_check;
alter table public.refunds
  add constraint refunds_reason_code_check
    check (reason_code is null or reason_code in
      ('policy_withdrawal','non_delivery','partial_delivery','chargeback',
       'admin_discretion','mentor_goodwill','institution_discretion'));

comment on column public.refunds.reason_code is
  'policy_withdrawal = the learner chose not to come. non_delivery = it did not happen. mentor_goodwill = the partner chose to, above what the policy owed. institution_discretion = the institution decided for a learner on its roster. The distinction matters legally and it is the first thing anyone asks about a refund.';

/**
 * The intent guard, re-declared from 139 with the two codes added and
 * nothing else changed.
 *
 * ⚠️  ONLY THE CODE LIST MOVES. This function reserves against the
 *     unreserved balance, handles the idempotency key, and computes tax —
 *     none of which is touched. Diff it against 139 before trusting this.
 */
create or replace function public.assert_refund_reason_code(p_code text)
returns void
language plpgsql immutable as $$
begin
  if p_code not in ('policy_withdrawal','non_delivery','partial_delivery',
                    'chargeback','admin_discretion','mentor_goodwill',
                    'institution_discretion') then
    raise exception 'VALIDATION_FAILED: unknown refund reason code %', p_code;
  end if;
end; $$;

comment on function public.assert_refund_reason_code is
  'One place for the refund reason vocabulary. 139 and 137 each inlined the same list, so adding a code meant finding every copy - this is the copy they should all call.';

comment on column public.refunds.initiated_as is
  'The authority the initiator acted under, not merely who clicked. A mentor refunding their own learner and staff overriding are different acts and are answered for differently.';

/**
 * A mentor refunds their own learner.
 *
 * ⚠️  THEIR OWN SESSION ONLY, and the reason bar is ten characters rather
 *     than the payer's three: they are moving somebody else's money, and
 *     the learner reads this reason.
 *
 * ⚠️  NO MINIMUM AMOUNT, DELIBERATELY. See the header — a partial refund
 *     here does not extinguish the learner's policy claim, because
 *     `compute_refund` quotes against the remaining balance. Imposing a
 *     floor would stop a mentor being generous in small amounts without
 *     protecting anybody.
 */
create or replace function public.mentor_request_refund(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_order public.payment_orders%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: the learner reads this - say why in at least ten characters';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;

  if v_order.mentor_id is distinct from v_uid then
    raise exception 'FORBIDDEN: a partner may only refund their own class';
  end if;
  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'refund.requested_by_partner', 'payment_order', p_order_id, trim(p_reason),
          jsonb_build_object('amountPaise', p_amount_paise, 'learnerId', v_order.learner_id));

  return public.queue_refund_intent_internal(
    p_order_id, p_amount_paise, trim(p_reason), 'mentor_goodwill', v_uid, null
  );
end; $$;

/**
 * An institution refunds a learner on one of its cohorts.
 *
 * Both conditions, not either: the caller must administer a cohort, AND the
 * class must actually be attached to that cohort, AND the learner must be on
 * its roster. A college may not refund an order that merely happens to
 * involve somebody who once joined a batch of theirs.
 */
create or replace function public.institution_request_refund(
  p_order_id uuid,
  p_cohort_id uuid,
  p_amount_paise integer,
  p_reason text
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_order public.payment_orders%rowtype;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: the learner reads this - say why in at least ten characters';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;

  if not public.can_admin_cohort(p_cohort_id) then
    raise exception 'FORBIDDEN: you do not run that cohort';
  end if;
  if not exists (
    select 1 from public.cohort_sessions
     where cohort_id = p_cohort_id and session_id = v_order.session_id
  ) then
    raise exception 'FORBIDDEN: that class is not attached to your cohort';
  end if;
  if not exists (
    select 1 from public.cohort_members
     where cohort_id = p_cohort_id and user_id = v_order.learner_id and status = 'active'
  ) then
    raise exception 'FORBIDDEN: that learner is not on your roster';
  end if;
  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'refund.requested_by_institution', 'payment_order', p_order_id, trim(p_reason),
          jsonb_build_object('amountPaise', p_amount_paise, 'cohortId', p_cohort_id,
                             'learnerId', v_order.learner_id));

  return public.queue_refund_intent_internal(
    p_order_id, p_amount_paise, trim(p_reason), 'institution_discretion', v_uid, null
  );
end; $$;

-- ── Enforcing it where a class reaches the institution's students ───────
--
--  ⚠️  A TRIGGER ON THE TABLE, NOT A CHECK INSIDE `attach_session_to_cohort`.
--
--      That function is the ordinary path, but it is not the only one: an
--      admin tool, a backfill or a repair script can insert into
--      `cohort_sessions` directly. A policy enforced in one function is a
--      policy with a side door — and the whole point of an institution's
--      terms is that its students can rely on them.
--
--      This is the same reasoning as 155, where guarding the advisory TABLE
--      rather than the create function is what caught the second way in.

create or replace function public.cohort_session_meets_policy()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_institution uuid;
  v_tier text;
begin
  select institution_id into v_institution from public.cohorts where id = new.cohort_id;
  if v_institution is null then return new; end if;

  if not public.session_meets_institution_policy(new.session_id, v_institution) then
    select coalesce(s.tier, (select default_tier from public.refund_policy_settings where id))
      into v_tier
      from public.sessions x
      left join public.session_refund_policy s on s.session_id = x.id
     where x.id = new.session_id;

    raise exception
      'REFUND_POLICY_MISMATCH: this class is sold under % terms, which this institution does not accept',
      coalesce(v_tier, 'unknown');
  end if;

  return new;
end; $$;

drop trigger if exists trg_cohort_session_meets_policy on public.cohort_sessions;
create trigger trg_cohort_session_meets_policy
  before insert or update of session_id on public.cohort_sessions
  for each row execute function public.cohort_session_meets_policy();

revoke all on function public.set_institution_refund_policy(uuid, text[], text, text) from public, anon;
revoke all on function public.session_meets_institution_policy(uuid, uuid) from public, anon;
revoke all on function public.mentor_request_refund(uuid, integer, text) from public, anon;
revoke all on function public.institution_request_refund(uuid, uuid, integer, text) from public, anon;

grant execute on function public.set_institution_refund_policy(uuid, text[], text, text) to authenticated, service_role;
grant execute on function public.session_meets_institution_policy(uuid, uuid) to authenticated, service_role;
grant execute on function public.mentor_request_refund(uuid, integer, text) to authenticated, service_role;
grant execute on function public.institution_request_refund(uuid, uuid, integer, text) to authenticated, service_role;
