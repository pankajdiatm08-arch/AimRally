-- ═══════════════════════════════════════════════════════════════════════
--  022 — Refund policy tiers (F23 completion, Sprint 6 Part 1)
--
--  ⚠️  THE FLOOR IS NOT CONFIGURABLE, AND THAT IS THE WHOLE POINT.
--
--      **If the session did not happen, the money goes back.** Not a
--      setting. Not a tier. Not something an admin can edit at 11pm.
--
--      Keeping payment for an undelivered service is an unfair trade
--      practice under the Consumer Protection Act, and it is precisely
--      the pattern that produces chargebacks — which migration 020
--      already builds recovery cases for. A "non-refundable on
--      cancellation" toggle would mean: a mentor cancels, a learner is
--      refused their money, that learner goes to their bank, and we
--      absorb a chargeback fee plus a recovery case plus a consumer
--      complaint. We would be shipping the cause of a problem we already
--      shipped the cure for.
--
--      So the rule, stated once:
--
--        "I chose not to come"  = policy applies.
--        "It did not happen"    = money back, in full, whatever the tier.
--
--      Enforced twice on purpose: a CHECK constraint makes it structural,
--      and a trigger raises NON_DELIVERY_REFUND_IS_MANDATORY so the API
--      can say WHY rather than surfacing a constraint name.
--
--  What IS configurable: everything on the learner-initiated side. This is
--  the model hotels and Airbnb use — the supplier picks a tier, the buyer
--  sees it before paying, and it applies automatically.
--
--  ⚠️  PERCENTAGES AND WINDOWS ARE CONFIGURATION, NOT LITERALS. Same
--      discipline as the tax rates in 021, and for the same reason: a
--      number baked into code is a number that is wrong the day it
--      changes, silently, for every order in between.
--
--  Basis points throughout. 10000 = 100%. Integer, like money, because a
--  percentage stored as a float eventually rounds a rupee off somebody's
--  refund.
--
--  NUMBERING NOTE: the Sprint 6 spec pencilled admin scopes in at 024 and
--  payer≠learner at 023. Payer≠learner is not being built yet, so scopes
--  land at 023 rather than leaving a hole. Migrations are forward-only and
--  applied in filename order; a gap would be harmless but confusing.
-- ═══════════════════════════════════════════════════════════════════════

-- ── The tiers ─────────────────────────────────────────────────────────
create table public.refund_policies (
  id                uuid primary key default gen_random_uuid(),

  tier              text not null check (tier in ('flexible','standard','strict')),
  label             text not null,
  description       text not null,

  -- The two boundaries between bands, in hours before the start. Named
  -- rather than hardcoded at 168/48 so a tier can be reshaped without a
  -- migration.
  far_hours         int not null check (far_hours > 0),
  near_hours        int not null check (near_hours > 0),

  -- Learner-initiated, by band. All basis points.
  refund_bps_far    int not null check (refund_bps_far between 0 and 10000),
  refund_bps_mid    int not null check (refund_bps_mid between 0 and 10000),
  refund_bps_near   int not null check (refund_bps_near between 0 and 10000),
  refund_bps_no_show int not null check (refund_bps_no_show between 0 and 10000),

  -- ⚠️  THE FLOOR. A row that says anything other than 10000 cannot exist.
  non_delivery_bps  int not null default 10000,

  version           int not null default 1 check (version >= 1),
  effective_from    date not null,
  effective_to      date,

  created_at        timestamptz not null default now(),

  constraint non_delivery_is_always_full
    check (non_delivery_bps = 10000),

  -- Cancelling LATER must never refund MORE. Without this a tier could be
  -- configured to reward waiting, which is nonsense that reads as a bug
  -- only after somebody exploits it.
  constraint refund_bands_are_monotonic
    check (refund_bps_far >= refund_bps_mid
       and refund_bps_mid >= refund_bps_near
       and refund_bps_near >= refund_bps_no_show),

  constraint bands_ordered check (far_hours > near_hours),
  constraint effective_range_sane
    check (effective_to is null or effective_to > effective_from)
);

comment on table public.refund_policies is
  'Learner-initiated refund terms, effective-dated. non_delivery_bps is pinned at 10000 by CHECK: if the session did not happen the money goes back, and no tier can say otherwise.';
comment on column public.refund_policies.non_delivery_bps is
  'Always 10000. The column exists so the guarantee is visible in the schema rather than implied by its absence.';

create unique index idx_one_current_policy_per_tier
  on public.refund_policies (tier) where effective_to is null;

create index idx_refund_policies_tier on public.refund_policies (tier, effective_from desc);

-- ⚠️  The trigger exists so the API can explain the refusal. The CHECK
--     above is what makes it impossible; this is what makes it legible.
create or replace function public.enforce_non_delivery_floor()
returns trigger
language plpgsql
as $$
begin
  if new.non_delivery_bps <> 10000 then
    raise exception 'NON_DELIVERY_REFUND_IS_MANDATORY: a policy cannot withhold money for a session that did not happen';
  end if;
  return new;
end;
$$;

create trigger trg_non_delivery_floor
  before insert or update on public.refund_policies
  for each row execute function public.enforce_non_delivery_floor();

-- ── The three tiers, exactly as specified ─────────────────────────────
--  7+ days / 48h-7 days / under 48h / no-show
insert into public.refund_policies
  (tier, label, description, far_hours, near_hours,
   refund_bps_far, refund_bps_mid, refund_bps_near, refund_bps_no_show, effective_from)
values
  ('flexible', 'Flexible',
   'Full refund up to 48 hours before the session, half after that.',
   168, 48, 10000, 10000, 5000, 0, date '2026-04-01'),
  ('standard', 'Standard',
   'Full refund up to 7 days before, half up to 48 hours, none after that.',
   168, 48, 10000, 5000, 0, 0, date '2026-04-01'),
  ('strict', 'Strict',
   'Half refund up to 7 days before. Nothing after that.',
   168, 48, 5000, 0, 0, 0, date '2026-04-01')
on conflict do nothing;

-- ── Platform-level settings ───────────────────────────────────────────
create table public.refund_policy_settings (
  id             boolean primary key default true check (id),

  -- Applied when a mentor does not choose.
  default_tier   text not null default 'standard'
                 check (default_tier in ('flexible','standard','strict')),

  -- Which tiers exist at all. Strict can be withheld from the platform
  -- entirely by removing it here.
  allowed_tiers  text[] not null default '{flexible,standard,strict}',

  updated_at     timestamptz not null default now(),

  constraint default_tier_is_allowed check (default_tier = any (allowed_tiers))
);

insert into public.refund_policy_settings (id) values (true) on conflict do nothing;

-- ── Per-user override, audited like a role grant ──────────────────────
create table public.user_policy_overrides (
  user_id       uuid primary key references public.profiles(id) on delete cascade,
  allowed_tiers text[] not null check (array_length(allowed_tiers, 1) >= 1),
  granted_by    uuid not null references public.profiles(id),
  reason        text not null check (length(trim(reason)) >= 10),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.user_policy_overrides is
  'Restricts one mentor to a subset of tiers. Two real uses: a new mentor capped at Flexible until they have a delivery record, and a mentor with complaints forced to Flexible as a corrective measure.';

create trigger trg_touch_policy_overrides before update on public.user_policy_overrides
  for each row execute function public.touch_updated_at();

-- ── What a session is sold under ──────────────────────────────────────
create table public.session_refund_policy (
  session_id  uuid primary key references public.sessions(id) on delete cascade,
  tier        text not null check (tier in ('flexible','standard','strict')),
  -- The exact policy ROW, not just the tier name. A tier reshaped later
  -- must not retroactively change what was sold.
  policy_id   uuid not null references public.refund_policies(id),
  set_by      uuid references public.profiles(id),
  set_at      timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger trg_touch_session_policy before update on public.session_refund_policy
  for each row execute function public.touch_updated_at();

-- ── What a LEARNER agreed to, frozen at purchase ──────────────────────
create table public.order_refund_policy (
  order_id        uuid primary key references public.payment_orders(id) on delete cascade,
  tier            text not null,
  policy_id       uuid not null references public.refund_policies(id),
  -- Shown and ticked at checkout. Recorded because "they were told" is a
  -- claim, and a timestamp is evidence.
  acknowledged_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

comment on table public.order_refund_policy is
  'IMMUTABLE. What a learner agreed to at checkout cannot be revised afterwards - not by the mentor changing the session, not by an admin, not by us.';

create or replace function public.prevent_order_policy_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'POLICY_FROZEN: the refund terms a learner agreed to at checkout cannot be changed';
end;
$$;

create trigger trg_order_policy_immutable
  before update or delete on public.order_refund_policy
  for each row execute function public.prevent_order_policy_mutation();

-- ── Why a refund happened ─────────────────────────────────────────────
--  Recorded on the refund itself, because "policy" and "non-delivery" are
--  legally different events that happen to move the same money.
alter table public.refunds
  add column if not exists reason_code text
    check (reason_code is null or reason_code in
      ('policy_withdrawal','non_delivery','partial_delivery','chargeback','admin_discretion'));

comment on column public.refunds.reason_code is
  'policy_withdrawal = the learner chose not to come. non_delivery = it did not happen. The distinction matters legally and it is the first thing anyone asks about a refund.';

-- ═══════════════════════════════════════════════════════════════════════
--  RLS
-- ═══════════════════════════════════════════════════════════════════════
alter table public.refund_policies         enable row level security;
alter table public.refund_policy_settings  enable row level security;
alter table public.user_policy_overrides   enable row level security;
alter table public.session_refund_policy   enable row level security;
alter table public.order_refund_policy     enable row level security;

-- The terms are shown before payment, so they are public by necessity.
create policy refund_policies_read on public.refund_policies
  for select using (true);
create policy refund_policy_settings_read on public.refund_policy_settings
  for select using (true);
create policy session_refund_policy_read on public.session_refund_policy
  for select using (true);

-- A mentor sees their own restriction; nobody sees anyone else's.
create policy policy_overrides_own on public.user_policy_overrides
  for select using (user_id = auth.uid() or public.is_admin());

create policy order_policy_party_read on public.order_refund_policy
  for select using (
    public.is_admin()
    or exists (select 1 from public.payment_orders o
               where o.id = order_refund_policy.order_id and o.learner_id = auth.uid())
  );

-- ═══════════════════════════════════════════════════════════════════════
--  Which tiers may this mentor choose?
--
--  The intersection of what the platform allows and what this user is
--  restricted to. An override can only NARROW, never widen — a mentor
--  cannot be granted a tier the platform has switched off.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.allowed_tiers_for(p_user_id uuid)
returns text[]
language plpgsql stable security definer set search_path = public
as $$
declare
  v_global   text[];
  v_override text[];
begin
  select allowed_tiers into v_global from public.refund_policy_settings where id;
  select allowed_tiers into v_override from public.user_policy_overrides where user_id = p_user_id;

  if v_override is null then
    return coalesce(v_global, '{flexible}'::text[]);
  end if;

  return array(
    select unnest(v_override) intersect select unnest(coalesce(v_global, '{}'::text[]))
  );
end;
$$;

create or replace function public.current_refund_policy(p_tier text)
returns public.refund_policies
language sql stable security definer set search_path = public
as $$
  select * from public.refund_policies
  where tier = p_tier and effective_to is null
  order by effective_from desc
  limit 1;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  A MENTOR PICKS A TIER FOR THEIR SESSION.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.set_session_refund_policy(
  p_session_id uuid,
  p_tier       text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_allowed text[];
  v_policy  public.refund_policies%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.mentor_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN: only the mentor sets their own refund policy';
  end if;

  -- A free session has no refund terms because there is nothing to refund.
  if v_session.price_paise = 0 then
    raise exception 'CONFLICT: a free session has no refund policy';
  end if;

  v_allowed := public.allowed_tiers_for(v_session.mentor_id);
  if not (p_tier = any (v_allowed)) then
    raise exception 'TIER_NOT_ALLOWED: % is not available to this mentor', p_tier;
  end if;

  select * into v_policy from public.current_refund_policy(p_tier);
  if v_policy.id is null then
    raise exception 'NOT_FOUND: no policy is in force for that tier';
  end if;

  insert into public.session_refund_policy (session_id, tier, policy_id, set_by)
  values (p_session_id, p_tier, v_policy.id, v_uid)
  on conflict (session_id) do update
    set tier = excluded.tier, policy_id = excluded.policy_id,
        set_by = excluded.set_by, set_at = now();

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_uid, 'mentor', 'refund_policy.set', 'session', p_session_id::text,
     json_build_object('tier', p_tier, 'policy_id', v_policy.id)::jsonb);

  return json_build_object('session_id', p_session_id, 'tier', p_tier,
                           'policy_id', v_policy.id);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  FREEZE THE POLICY ONTO AN ORDER AT CHECKOUT.
--
--  Called once, when the learner pays. After this the mentor can change
--  the session's tier as much as they like and this order keeps what was
--  agreed — enforced by the immutability trigger, not by convention.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.freeze_order_refund_policy(p_order_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_session public.session_refund_policy%rowtype;
  v_tier    text;
  v_policy  public.refund_policies%rowtype;
  v_default text;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  -- Already frozen. Asking twice is a no-op, not an error: checkout can
  -- retry and a retry must not raise.
  if exists (select 1 from public.order_refund_policy where order_id = p_order_id) then
    return json_build_object('order_id', p_order_id, 'created', false);
  end if;

  select * into v_session from public.session_refund_policy
  where session_id = v_order.session_id;

  if found then
    v_tier := v_session.tier;
    select * into v_policy from public.refund_policies where id = v_session.policy_id;
  else
    -- The mentor never chose. Fall back to the platform default.
    select default_tier into v_default from public.refund_policy_settings where id;
    v_tier := coalesce(v_default, 'flexible');
    select * into v_policy from public.current_refund_policy(v_tier);
  end if;

  if v_policy.id is null then
    raise exception 'NOT_FOUND: no policy is in force to sell under';
  end if;

  insert into public.order_refund_policy (order_id, tier, policy_id)
  values (p_order_id, v_tier, v_policy.id);

  return json_build_object('order_id', p_order_id, 'tier', v_tier,
                           'policy_id', v_policy.id, 'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  COMPUTE A REFUND.
--
--  The one function that decides how much money goes back, and why.
--
--  ⚠️  READ THE ORDER OF THE BRANCHES. Non-delivery is checked FIRST and
--      returns 100% without ever looking at the tier. Partial delivery is
--      checked SECOND and is pro-rata by milestone, also without the
--      tier. Only a learner-initiated withdrawal reaches the policy at
--      all.
--
--      Getting this order wrong is how a platform ends up telling someone
--      their money is non-refundable because a mentor cancelled.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.compute_refund(
  p_order_id  uuid,
  p_situation text
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order     public.payment_orders%rowtype;
  v_policy    public.refund_policies%rowtype;
  v_frozen    public.order_refund_policy%rowtype;
  v_session   public.sessions%rowtype;
  v_refundable integer;
  v_bps       int;
  v_hours     numeric;
  v_band      text;
  v_total     int;
  v_done      int;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  -- Never refund more than is still refundable.
  v_refundable := v_order.amount_paise - v_order.refunded_paise;
  if v_refundable <= 0 then
    return json_build_object('refund_paise', 0, 'reason_code', 'policy_withdrawal',
                             'basis', 'nothing left to refund');
  end if;

  -- ── 1. NON-DELIVERY. 100%, always, whatever the tier. ──────────────
  if p_situation in ('mentor_cancelled','pool_not_filled','mentor_no_show',
                     'not_held','platform_cancelled') then
    return json_build_object(
      'refund_paise', v_refundable,
      'refund_bps', 10000,
      'reason_code', 'non_delivery',
      'tier_consulted', false,
      'basis', 'the session did not happen');
  end if;

  -- ── 2. PARTIAL DELIVERY. Pro-rata by milestone, never by tier. ─────
  if p_situation = 'partial_delivery' then
    select count(*), count(*) filter (where completed_at is not null)
      into v_total, v_done
    from public.session_deliverables where session_id = v_order.session_id;

    if coalesce(v_total, 0) = 0 then
      -- Nothing was declared, so nothing can be shown delivered.
      return json_build_object('refund_paise', v_refundable, 'refund_bps', 10000,
                               'reason_code', 'partial_delivery', 'tier_consulted', false,
                               'basis', 'no milestones were declared');
    end if;

    return json_build_object(
      'refund_paise', (v_refundable::bigint * (v_total - v_done)) / v_total,
      'refund_bps', ((v_total - v_done) * 10000) / v_total,
      'reason_code', 'partial_delivery',
      'tier_consulted', false,
      'milestones_total', v_total,
      'milestones_delivered', v_done,
      'basis', format('%s of %s milestones delivered', v_done, v_total));
  end if;

  if p_situation not in ('learner_withdrawal','learner_no_show') then
    raise exception 'VALIDATION_FAILED: unknown refund situation %', p_situation;
  end if;

  -- ── 3. LEARNER-INITIATED. Now, and only now, the tier applies. ─────
  select * into v_frozen from public.order_refund_policy where order_id = p_order_id;
  if found then
    select * into v_policy from public.refund_policies where id = v_frozen.policy_id;
  end if;

  -- No policy was ever frozen — either the flag was off when they paid,
  -- or this order predates the engine. FAIL TOWARD THE LEARNER.
  if v_policy.id is null then
    return json_build_object('refund_paise', v_refundable, 'refund_bps', 10000,
                             'reason_code', 'policy_withdrawal', 'tier_consulted', false,
                             'basis', 'no policy was agreed, so the most generous terms apply');
  end if;

  if p_situation = 'learner_no_show' then
    v_bps := v_policy.refund_bps_no_show;
    v_band := 'no-show';
  else
    select * into v_session from public.sessions where id = v_order.session_id;
    v_hours := extract(epoch from (v_session.scheduled_at - now())) / 3600.0;

    if v_hours >= v_policy.far_hours then
      v_bps := v_policy.refund_bps_far;
      v_band := format('%s+ hours before', v_policy.far_hours);
    elsif v_hours >= v_policy.near_hours then
      v_bps := v_policy.refund_bps_mid;
      v_band := format('%s-%s hours before', v_policy.near_hours, v_policy.far_hours);
    else
      v_bps := v_policy.refund_bps_near;
      v_band := format('under %s hours before', v_policy.near_hours);
    end if;
  end if;

  return json_build_object(
    'refund_paise', (v_refundable::bigint * v_bps) / 10000,
    'refund_bps', v_bps,
    'reason_code', 'policy_withdrawal',
    'tier_consulted', true,
    'tier', v_frozen.tier,
    'band', v_band,
    'basis', format('%s policy, %s', v_frozen.tier, v_band));
end;
$$;

comment on function public.compute_refund is
  'Non-delivery is checked BEFORE the tier and returns 100%. Partial delivery is pro-rata by milestone and also skips the tier. Only a learner-initiated withdrawal consults the policy at all.';

-- ═══════════════════════════════════════════════════════════════════════
--  ADMIN: restrict a mentor to a subset of tiers. Audited.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.admin_set_policy_override(
  p_user_id uuid,
  p_tiers   text[],
  p_reason  text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_bad text;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'REASON_REQUIRED: say why this mentor is being restricted';
  end if;
  if p_tiers is null or array_length(p_tiers, 1) is null then
    raise exception 'VALIDATION_FAILED: at least one tier must remain available';
  end if;

  select t into v_bad from unnest(p_tiers) t
  where t not in ('flexible','standard','strict') limit 1;
  if v_bad is not null then
    raise exception 'VALIDATION_FAILED: unknown tier %', v_bad;
  end if;

  insert into public.user_policy_overrides (user_id, allowed_tiers, granted_by, reason)
  values (p_user_id, p_tiers, v_uid, p_reason)
  on conflict (user_id) do update
    set allowed_tiers = excluded.allowed_tiers,
        granted_by = excluded.granted_by,
        reason = excluded.reason;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'refund_policy.override', 'profile', p_user_id::text, p_reason,
     json_build_object('allowed_tiers', p_tiers)::jsonb);

  return json_build_object('user_id', p_user_id, 'allowed_tiers', p_tiers);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  REFUND, NOW RECORDING WHY.
--
--  Redefined from 021 to carry `p_reason_code`. The column was added
--  above; a refund written without it would leave the one question
--  everybody asks — "was this a policy decision or did it not happen?" —
--  answerable only by reading the free-text reason and guessing.
--
--  The parameter defaults to null so the existing three-argument call
--  sites keep working unchanged.
--
--  Everything else is byte-for-byte the 021 body: the proportional tax
--  reversal, the gapless credit-note numbering, the balance check.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.request_refund(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason   text,
  p_reason_code text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_order   public.payment_orders%rowtype;
  v_refund  uuid;
  v_invoice public.invoices%rowtype;
  v_fy      text;
  v_number  int;
  v_label   text;
  v_bps     int := 0;
  v_taxable integer;
  v_tax     integer;
  v_code    text := coalesce(p_reason_code, 'admin_discretion');
begin
  if v_code not in ('policy_withdrawal','non_delivery','partial_delivery',
                    'chargeback','admin_discretion') then
    raise exception 'VALIDATION_FAILED: unknown refund reason code %', v_code;
  end if;

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  if v_order.learner_id <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;
  if p_amount_paise <= 0 or p_amount_paise > (v_order.amount_paise - v_order.refunded_paise) then
    raise exception 'VALIDATION_FAILED: refund exceeds the refundable balance';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  insert into public.refunds (order_id, amount_paise, reason, requested_by, reason_code)
  values (p_order_id, p_amount_paise, p_reason, v_uid, v_code)
  returning id into v_refund;

  select * into v_invoice from public.invoices where order_id = p_order_id;
  if found then
    v_fy := v_invoice.financial_year;
    insert into public.invoice_series (financial_year, last_number)
    values (v_fy, 0) on conflict (financial_year) do nothing;

    select coalesce(max(number), 0) + 1 into v_number
    from public.credit_notes where financial_year = v_fy;

    v_label := 'MP/CN/' || v_fy || '/' || lpad(v_number::text, 6, '0');

    v_bps     := coalesce(v_invoice.tax_rate_bps, 0);
    v_taxable := (p_amount_paise::bigint * 10000) / (10000 + v_bps);
    v_tax     := p_amount_paise - v_taxable;

    insert into public.credit_notes
      (invoice_id, refund_id, financial_year, number, note_number, amount_paise,
       reason, taxable_value_paise, tax_rate_bps, tax_amount_paise)
    values
      (v_invoice.id, v_refund, v_fy, v_number, v_label, p_amount_paise,
       p_reason, v_taxable, v_bps, v_tax);
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, null, 'refund.requested', 'payment_order', p_order_id::text, p_reason,
     json_build_object('amount_paise', p_amount_paise, 'refund_id', v_refund,
                       'reason_code', v_code,
                       'tax_reversed_paise', coalesce(v_tax, 0))::jsonb);

  return json_build_object('refund_id', v_refund, 'amount_paise', p_amount_paise,
                           'credit_note', v_label, 'reason_code', v_code,
                           'tax_reversed_paise', coalesce(v_tax, 0));
end;
$$;

-- ── Flag ──────────────────────────────────────────────────────────────
--  OFF means every session behaves as FLEXIBLE — the most generous terms.
--  Failing safe here means failing toward the learner, which is the only
--  safe direction for a rule about withholding money.
insert into public.feature_flags (key, enabled, description) values
  ('enableRefundPolicies', false,
   'Mentor-selected refund tiers. Off means every session is Flexible.')
on conflict (key) do nothing;
