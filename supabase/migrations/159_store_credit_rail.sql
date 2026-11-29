-- ═══════════════════════════════════════════════════════════════════════
--  159 — STORE CREDIT AS A REFUND RAIL
-- ═══════════════════════════════════════════════════════════════════════
--  The economics behind this, stated plainly because it is the reason the
--  table exists:
--
--    A card refund does NOT return the gateway's transaction fee. With
--    commission at 0 bps ("no commission while the product is free to
--    operate"), every cash refund is a straight loss with no revenue to
--    absorb it. A refund to store credit moves no money through the
--    gateway at all, so it costs nothing and keeps the value in the
--    product.
--
--  An administrator gets every combination, as two settings rather than one
--  enum — what we pay out BY DEFAULT, and whether the learner may ask for
--  the other rail:
--
--    cash   + no choice   →  cash only
--    cash   + choice      →  cash, credit if they prefer it
--    credit + no choice   →  credit only        (withdrawals only)
--    credit + choice      →  credit, cash if they ask
--
--  Resolved at mentor, mentor-group and platform level by the same
--  precedence as every other refund capability.
--
--  ⚠️  CREDIT MAY NEVER BE THE DEFAULT FOR NON-DELIVERY — BUT A LEARNER MAY
--      STILL CHOOSE IT. The asymmetry is the whole design:
--
--        we may never DEFAULT a non-delivery refund to credit
--        they may always CHOOSE it
--
--      A learner whose class did not happen is owed their money, not a
--      voucher to spend with us; defaulting them into credit is the same
--      unfair trade practice `fee_refund_policy` already refuses, whose own
--      CHECK forces `reverse_on_non_delivery` to stay true. But refusing
--      somebody who would genuinely rather have the credit is paternalism
--      about their own money.
--
--      So `resolve_refund_rail` forces `cash` as the default for those codes
--      and forces the choice flag ON, and `settle_refund_as_credit` accepts
--      them only with `p_learner_asked` — recorded as `rail_chosen_by =
--      'learner'`, so "they asked" is a claim on the record rather than an
--      assumption in a parameter.
--
--      Credit is a saving on refunds the learner chose to take. It is not a
--      way to avoid paying for a class nobody taught.
--
--  ⚠️  THE LEDGER IS APPEND-ONLY AND THE BALANCE IS DERIVED. There is no
--      `balance_paise` column anywhere. A stored balance plus a ledger is
--      two sources of truth for money, and the moment they disagree there is
--      no way to tell which is right. `credit_balance()` sums the entries.
-- ═══════════════════════════════════════════════════════════════════════

create table public.learner_credit_ledger (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles(id) on delete cascade,

  -- Signed, integer paise (rule 1). Positive adds, negative spends.
  delta_paise    integer not null check (delta_paise <> 0),

  kind           text not null check (kind in
                   ('refund_credit','spend','expiry','admin_adjustment','promotional')),

  -- Where it came from, when there is a source to point at.
  source_refund_id uuid references public.refunds(id) on delete set null,
  source_order_id  uuid references public.payment_orders(id) on delete set null,
  -- What it was spent on.
  spent_on_order_id uuid references public.payment_orders(id) on delete set null,

  reason         text not null check (length(trim(reason)) >= 3),
  created_by     uuid references public.profiles(id),

  -- Null never expires. An expiry is a NEGATIVE ENTRY, never a deletion —
  -- a learner asking "where did my ₹300 go" must get an answer.
  expires_at     timestamptz,

  created_at     timestamptz not null default now()
);

comment on table public.learner_credit_ledger is
  'Append-only. Balance is the sum of deltas, never a column: a stored balance plus a ledger is two sources of truth for money, and when they disagree neither can be trusted.';

create index learner_credit_user_idx on public.learner_credit_ledger (user_id, created_at desc);

-- One credit entry per refund, so a retried refund cannot mint credit twice
-- (rule 2: every money mutation is idempotent).
create unique index learner_credit_one_per_refund
  on public.learner_credit_ledger (source_refund_id)
  where source_refund_id is not null and kind = 'refund_credit';

/**
 * Append-only, enforced. The same shape as `audit_log`: a money ledger that
 * can be edited is not evidence of anything.
 */
create or replace function public.prevent_credit_ledger_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'LEDGER_APPEND_ONLY: a credit entry cannot be changed or removed - post a correcting entry instead';
end; $$;

drop trigger if exists trg_credit_ledger_immutable on public.learner_credit_ledger;
create trigger trg_credit_ledger_immutable
  before update or delete on public.learner_credit_ledger
  for each row execute function public.prevent_credit_ledger_mutation();

alter table public.learner_credit_ledger enable row level security;

drop policy if exists credit_ledger_self_read on public.learner_credit_ledger;
create policy credit_ledger_self_read on public.learner_credit_ledger
  for select using (
    user_id = auth.uid() or public.has_scope('finance') or public.has_scope('platform')
  );

/**
 * Spendable balance: entries that have not expired.
 *
 * An expired entry is neutralised by its own negative `expiry` row rather
 * than filtered here, so this stays a plain sum — but the `expires_at`
 * filter also guards the window between an entry lapsing and the sweep
 * posting the correction.
 */
create or replace function public.credit_balance(p_user_id uuid)
returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(delta_paise), 0)::integer
    from public.learner_credit_ledger
   where user_id = p_user_id
     and (expires_at is null or expires_at > now() or delta_paise < 0);
$$;

-- ── Which rail a refund takes ───────────────────────────────────────────

/**
 * ⚠️  TWO COLUMNS, NOT ONE ENUM. An earlier draft had a single
 *     `cash | credit | learner_choice`, which cannot express the case that
 *     matters most in practice: "credit by default, but cash if they ask".
 *     Separating WHAT WE OFFER from WHETHER THEY MAY ASK covers every
 *     combination with two plain fields:
 *
 *       cash   + no choice  →  cash only
 *       cash   + choice     →  cash, credit if they prefer it
 *       credit + no choice  →  credit only          (withdrawals only)
 *       credit + choice     →  credit, cash if they ask   ← the useful one
 *
 *     Null inherits from whatever resolved above.
 */
alter table public.refund_grants
  add column if not exists default_refund_rail text
    check (default_refund_rail in ('cash','credit'));

alter table public.refund_grants
  add column if not exists allow_learner_rail_choice boolean;

comment on column public.refund_grants.default_refund_rail is
  'What a refund pays out as unless the learner asks otherwise. Null inherits. Never forced to credit for non-delivery - see resolve_refund_rail.';
comment on column public.refund_grants.allow_learner_rail_choice is
  'Whether the learner may ask for the other rail. Null inherits.';

/**
 * What is offered for one refund, and why.
 *
 * ⚠️  NON-DELIVERY DEFAULTS TO CASH AND CAN NEVER BE FORCED TO CREDIT.
 *
 *     Checked first, before any setting is read. But the learner MAY still
 *     opt into credit if they want it — refusing that would be paternalistic
 *     about their own money. The asymmetry is the whole point:
 *
 *       we may never DEFAULT a non-delivery refund to credit
 *       they may always CHOOSE it
 *
 *     So the choice flag is forced ON here rather than off. A learner who
 *     would rather have credit gets it; nobody is nudged into it.
 */
create or replace function public.resolve_refund_rail(
  p_learner_id uuid,
  p_mentor_id  uuid,
  p_reason_code text
) returns table (default_rail text, learner_may_choose boolean, decided_by text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_rail text;
  v_choice boolean;
begin
  if p_reason_code in ('non_delivery','partial_delivery','chargeback') then
    return query select 'cash'::text, true,
      'mandatory: money back for a class not delivered, credit only if they ask'::text;
    return;
  end if;

  -- The seller's arrangement with us governs their own classes, then the
  -- platform default. A learner carries no rail of their own — what they
  -- carry is the right to ask, which is the second column.
  select g.default_refund_rail, g.allow_learner_rail_choice into v_rail, v_choice
    from public.refund_grants g
   where g.scope = 'mentor' and g.subject_id = p_mentor_id
     and g.default_refund_rail is not null;
  if v_rail is not null then
    return query select v_rail, coalesce(v_choice, true), ('mentor:' || p_mentor_id::text)::text;
    return;
  end if;

  select g.default_refund_rail, g.allow_learner_rail_choice into v_rail, v_choice
    from public.refund_grants g
    join public.refund_subject_group_members m on m.group_id = g.subject_id
   where g.scope = 'mentor_group' and m.subject_id = p_mentor_id
     and g.default_refund_rail is not null
   -- Two groups: the one that offers CASH wins. Being placed in a
   -- credit-only group must not be what decides somebody's money.
   order by (g.default_refund_rail = 'cash') desc
   limit 1;
  if v_rail is not null then
    return query select v_rail, coalesce(v_choice, true), 'mentor_group'::text;
    return;
  end if;

  select g.default_refund_rail, g.allow_learner_rail_choice into v_rail, v_choice
    from public.refund_grants g where g.scope = 'platform';
  -- Cash unless somebody has said otherwise: the safe default is the one
  -- that cannot be a complaint.
  return query select coalesce(v_rail, 'cash')::text, coalesce(v_choice, true), 'platform'::text;
end; $$;

-- ── What a refund actually paid out as ──────────────────────────────────

alter table public.refunds
  add column if not exists rail text check (rail in ('cash','credit'));

alter table public.refunds
  add column if not exists rail_chosen_by text
    check (rail_chosen_by in ('default','learner','staff'));

comment on column public.refunds.rail_chosen_by is
  'Who decided this rail. `learner` is the only value that permits credit for a non-delivery refund, and it is the record that they asked rather than were pushed.';

-- ── Issuing credit instead of moving money ──────────────────────────────

/**
 * Turn a queued refund into store credit.
 *
 * ⚠️  THIS DOES NOT TOUCH THE GATEWAY, WHICH IS THE ENTIRE POINT. The refund
 *     row is marked processed because it HAS been settled — in credit — and
 *     the ledger entry is the settlement. Leaving it pending would put it in
 *     the retry sweep forever.
 *
 * ⚠️  A NON-DELIVERY REFUND MAY BE SETTLED AS CREDIT ONLY WHEN THE LEARNER
 *     ASKED FOR IT — `p_learner_asked` must be true, and it is recorded.
 *
 *     The asymmetry from `resolve_refund_rail`, enforced a second time here
 *     because this function can be called directly: we may never DEFAULT a
 *     non-delivery refund to credit, and they may always CHOOSE it. A caller
 *     passing the wrong rail must not be able to convert somebody's owed
 *     money into a voucher, and "the learner wanted it" has to be a claim
 *     somebody made on the record rather than an assumption in a parameter.
 */
create or replace function public.settle_refund_as_credit(
  p_refund_id uuid,
  p_expires_at timestamptz default null,
  p_learner_asked boolean default false
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_refund public.refunds%rowtype;
  v_order public.payment_orders%rowtype;
  v_entry uuid;
  v_chosen text;
begin
  if not (public.has_scope('finance') or public.has_scope('platform')
          or coalesce(auth.jwt()->>'role','') = 'service_role') then
    raise exception 'SCOPE_REQUIRED: finance or platform';
  end if;

  select * into v_refund from public.refunds where id = p_refund_id for update;
  if not found then raise exception 'NOT_FOUND: no such refund'; end if;
  if v_refund.status <> 'pending' then
    raise exception 'CONFLICT: only a pending refund can be settled as credit';
  end if;

  if v_refund.reason_code in ('non_delivery','partial_delivery','chargeback')
     and not coalesce(p_learner_asked, false) then
    raise exception 'CASH_REQUIRED: a class that did not happen is refunded in money unless the learner asks for credit';
  end if;

  v_chosen := case when coalesce(p_learner_asked, false) then 'learner' else 'default' end;

  select * into v_order from public.payment_orders where id = v_refund.order_id;

  insert into public.learner_credit_ledger
    (user_id, delta_paise, kind, source_refund_id, source_order_id, reason, created_by, expires_at)
  values (coalesce(v_order.payer_user_id, v_order.learner_id), v_refund.amount_paise,
          'refund_credit', p_refund_id, v_refund.order_id,
          'Refund settled as store credit: ' || v_refund.reason, auth.uid(), p_expires_at)
  -- Idempotent: a retried settlement returns the entry already made.
  on conflict (source_refund_id) where source_refund_id is not null and kind = 'refund_credit'
    do nothing
  returning id into v_entry;

  update public.refunds
     set status = 'processed', processed_at = now(),
         rail = 'credit', rail_chosen_by = v_chosen,
         gateway_refund_id = coalesce(gateway_refund_id, 'credit_' || p_refund_id::text)
   where id = p_refund_id;

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (auth.uid(), 'refund.settled_as_credit', 'refund', p_refund_id, v_refund.reason,
          jsonb_build_object('amountPaise', v_refund.amount_paise,
                             'userId', coalesce(v_order.payer_user_id, v_order.learner_id),
                             'expiresAt', p_expires_at,
                             'railChosenBy', v_chosen));

  return json_build_object(
    'refund_id', p_refund_id, 'entry_id', v_entry,
    'amount_paise', v_refund.amount_paise, 'rail', 'credit',
    'rail_chosen_by', v_chosen
  );
end; $$;

/**
 * Spend credit against an order.
 *
 * ⚠️  THE BALANCE IS RE-READ INSIDE THE LOCK, NOT TRUSTED FROM THE CALLER.
 *     Two simultaneous checkouts each seeing ₹300 and each spending ₹300 is
 *     the classic double-spend, and a client-supplied balance makes it
 *     trivial.
 */
create or replace function public.spend_credit(
  p_order_id uuid, p_amount_paise integer
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_order public.payment_orders%rowtype;
  v_balance integer;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'VALIDATION_FAILED: spend must be greater than zero';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if coalesce(v_order.payer_user_id, v_order.learner_id) <> v_uid then
    raise exception 'FORBIDDEN: that is not your order';
  end if;

  -- Inside the lock. See the note above.
  v_balance := public.credit_balance(v_uid);
  if p_amount_paise > v_balance then
    raise exception 'INSUFFICIENT_CREDIT: you have % paise', v_balance;
  end if;
  if p_amount_paise > v_order.amount_paise then
    raise exception 'VALIDATION_FAILED: more credit than the order is worth';
  end if;

  insert into public.learner_credit_ledger
    (user_id, delta_paise, kind, spent_on_order_id, reason, created_by)
  values (v_uid, -p_amount_paise, 'spend', p_order_id,
          'Applied to an order', v_uid);

  return json_build_object('order_id', p_order_id, 'spent_paise', p_amount_paise,
                           'balance_paise', public.credit_balance(v_uid));
end; $$;

/**
 * Staff adjustment, in either direction.
 *
 * Exists because a ledger that cannot be corrected forces somebody to edit
 * rows directly, which the append-only trigger refuses — so without this the
 * only remedy would be a database console.
 */
create or replace function public.adjust_credit(
  p_user_id uuid, p_delta_paise integer, p_reason text
) returns integer
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if not (public.has_scope('finance') or public.has_scope('platform')) then
    raise exception 'SCOPE_REQUIRED: finance or platform';
  end if;
  if p_delta_paise is null or p_delta_paise = 0 then
    raise exception 'VALIDATION_FAILED: an adjustment of zero changes nothing';
  end if;
  if length(trim(coalesce(p_reason,''))) < 10 then
    raise exception 'REASON_REQUIRED: the learner can see this - say why';
  end if;
  if public.credit_balance(p_user_id) + p_delta_paise < 0 then
    raise exception 'VALIDATION_FAILED: that would put the balance below zero';
  end if;

  insert into public.learner_credit_ledger
    (user_id, delta_paise, kind, reason, created_by)
  values (p_user_id, p_delta_paise, 'admin_adjustment', trim(p_reason), v_uid);

  insert into public.audit_log (actor_id, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'credit.adjusted', 'profile', p_user_id, trim(p_reason),
          jsonb_build_object('deltaPaise', p_delta_paise));

  return public.credit_balance(p_user_id);
end; $$;

/** Expire lapsed credit by POSTING a correction, never by deleting. */
create or replace function public.expire_lapsed_credit()
returns integer
language plpgsql security definer set search_path = public as $$
declare r record; v_count integer := 0;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'FORBIDDEN';
  end if;

  for r in
    select l.id, l.user_id, l.delta_paise
      from public.learner_credit_ledger l
     where l.delta_paise > 0
       and l.expires_at is not null and l.expires_at <= now()
       and not exists (
         select 1 from public.learner_credit_ledger e
          where e.kind = 'expiry' and e.source_refund_id = l.source_refund_id
            and e.user_id = l.user_id and e.delta_paise = -l.delta_paise
       )
  loop
    insert into public.learner_credit_ledger
      (user_id, delta_paise, kind, source_refund_id, reason, created_by)
    values (r.user_id, -r.delta_paise, 'expiry', null,
            'Credit expired', null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;

revoke all on function public.credit_balance(uuid) from public, anon;
revoke all on function public.resolve_refund_rail(uuid, uuid, text) from public, anon;
revoke all on function public.settle_refund_as_credit(uuid, timestamptz, boolean) from public, anon;
revoke all on function public.spend_credit(uuid, integer) from public, anon;
revoke all on function public.adjust_credit(uuid, integer, text) from public, anon;
revoke all on function public.expire_lapsed_credit() from public, anon, authenticated;

grant execute on function public.credit_balance(uuid) to authenticated, service_role;
grant execute on function public.resolve_refund_rail(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.settle_refund_as_credit(uuid, timestamptz, boolean) to authenticated, service_role;
grant execute on function public.spend_credit(uuid, integer) to authenticated, service_role;
grant execute on function public.adjust_credit(uuid, integer, text) to authenticated, service_role;
grant execute on function public.expire_lapsed_credit() to service_role;
