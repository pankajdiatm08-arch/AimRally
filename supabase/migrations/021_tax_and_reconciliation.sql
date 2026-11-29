-- ═══════════════════════════════════════════════════════════════════════
--  021 — Tax configuration, and daily reconciliation with the aggregator
--        (F30 completion, plus the gap that only shows up in month three)
--
--  ── PART ONE: TAX ────────────────────────────────────────────────────
--
--  ⚠️  EVERY NUMBER IN THIS FILE IS A PLACEHOLDER AND NEEDS A CHARTERED
--      ACCOUNTANT TO CONFIRM IT.
--
--      The GST rate, the SAC code, the TDS section, the TDS rate and the
--      annual threshold below are the values that were correct for an
--      online education intermediary at the time of writing. They are
--      seeded so the system is testable end to end. They are NOT tax
--      advice, and they change with every finance act.
--
--      What matters architecturally is that they live in a TABLE and are
--      effective-dated. When a CA gives you the real numbers you insert a
--      new row with a new effective_from; you do not edit code, you do not
--      redeploy, and last year's invoices keep last year's rate — which is
--      the whole point, because reissuing an old invoice at a new rate is
--      the kind of error that is found by an assessment rather than by you.
--
--      `src/lib/payments/tax.test.ts` fails the build if any of these
--      values appears as a literal in application code.
--
--  GST IS INCLUSIVE OF THE DISPLAYED PRICE. A learner who is shown ₹999
--  pays ₹999. The invoice decomposes that into a taxable value and tax,
--  rather than adding tax on top at the payment screen. Both are legal;
--  the inclusive one is what Indian consumers expect, and it means the
--  total always equals the integer paise we actually charged, with no
--  rounding drift between the order and the invoice.
--
--  ── PART TWO: RECONCILIATION ─────────────────────────────────────────
--
--  `payment_orders` MIRRORS the aggregator's state, and mirrors drift. A
--  webhook is missed, a call times out after the gateway succeeded, a
--  refund is issued by hand in their dashboard. Without a daily
--  comparison you find out months later, from a mentor asking where their
--  money is.
--
--  ⚠️  THE RECONCILIATION JOB READS AND REPORTS. IT NEVER MUTATES MONEY
--      STATE. An automated correction that gets the direction wrong turns
--      a reporting problem into a financial one, and it does it silently
--      and at scale. Every correction is an explicit admin action with a
--      reason, and it is audited.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Who we are on an invoice ──────────────────────────────────────────
--  This is the PLATFORM's own registration, printed on our own invoices
--  because the law requires it there. It is not a user's PAN and rule 9
--  does not apply: rule 9 is about never holding other people's
--  identifiers, and this one is already public on every invoice we issue.
create table public.tax_identity (
  id            boolean primary key default true check (id),
  legal_name    text,
  gstin         text,
  address       text,
  place_of_supply_state_code text,
  updated_at    timestamptz not null default now()
);

insert into public.tax_identity (id) values (true) on conflict do nothing;

comment on table public.tax_identity is
  'The platform''s own registration details, as printed on our invoices. Left null until the entity is registered - an invoice must not print a placeholder GSTIN.';

-- ── Effective-dated rates ─────────────────────────────────────────────
create table public.tax_rates (
  id              uuid primary key default gen_random_uuid(),

  kind            text not null check (kind in ('gst','tds')),

  -- SAC code for GST; the section (e.g. the professional-fees section)
  -- for TDS. Text because both are codes, not numbers.
  code            text not null,
  label           text not null,

  -- Basis points. 1800 = 18.00%. Integer, like money, for the same
  -- reason: a percentage stored as a float eventually rounds a rupee off
  -- somebody's invoice.
  rate_bps        int not null check (rate_bps between 0 and 10000),

  -- TDS only: nothing is deducted until cumulative payouts in the
  -- financial year cross this. Null for GST.
  threshold_paise bigint check (threshold_paise is null or threshold_paise >= 0),

  effective_from  date not null,
  effective_to    date,

  note            text,
  created_at      timestamptz not null default now(),

  constraint effective_range_sane
    check (effective_to is null or effective_to > effective_from)
);

comment on table public.tax_rates is
  'PLACEHOLDER VALUES - a chartered accountant must confirm every one. Effective-dated so last year''s invoices keep last year''s rate.';
comment on column public.tax_rates.rate_bps is
  'Basis points. 1800 = 18.00%. Integer for the same reason money is.';

create index idx_tax_rates_lookup on public.tax_rates (kind, effective_from desc);

-- Only one rate of each kind may be in force at a time.
create unique index idx_one_current_rate_per_kind
  on public.tax_rates (kind) where effective_to is null;

-- ⚠️  PLACEHOLDERS. Confirm with a CA before taking real money.
insert into public.tax_rates (kind, code, label, rate_bps, threshold_paise, effective_from, note) values
  ('gst', '999293', 'GST on commercial training and coaching services',
   1800, null, date '2026-04-01',
   'PLACEHOLDER - confirm rate and SAC with a CA. Inclusive of the displayed price.'),
  ('tds', '194J', 'TDS on professional or technical services',
   1000, 3000000, date '2026-04-01',
   'PLACEHOLDER - confirm section, rate and annual threshold with a CA. Threshold is per mentor per financial year, in paise.')
on conflict do nothing;

-- ── Tax on invoices. Columns, not a separate table: an invoice line and
--    its tax are one immutable document.
alter table public.invoices
  add column if not exists taxable_value_paise integer,
  add column if not exists tax_rate_bps        int,
  add column if not exists tax_amount_paise    integer,
  add column if not exists sac_code            text,
  add column if not exists gstin               text;

comment on column public.invoices.taxable_value_paise is
  'amount_paise decomposed: taxable + tax = amount, exactly, in integer paise. The displayed price is tax-inclusive.';

alter table public.credit_notes
  add column if not exists taxable_value_paise integer,
  add column if not exists tax_rate_bps        int,
  add column if not exists tax_amount_paise    integer;

-- ── TDS ledger: cumulative per mentor per financial year ──────────────
create table public.tds_ledger (
  id              uuid primary key default gen_random_uuid(),
  mentor_id       uuid not null references public.profiles(id) on delete cascade,
  payout_id       uuid references public.payouts(id) on delete set null,

  financial_year  text not null,
  gross_paise     integer not null check (gross_paise >= 0),
  tds_paise       integer not null check (tds_paise >= 0),
  section         text not null,
  rate_bps        int not null,

  -- Cumulative gross for the year AFTER this row, so a statement can be
  -- rendered without re-summing the whole year.
  cumulative_gross_paise bigint not null check (cumulative_gross_paise >= 0),

  created_at      timestamptz not null default now(),

  unique (payout_id)
);

create index idx_tds_mentor_fy on public.tds_ledger (mentor_id, financial_year);

comment on table public.tds_ledger is
  'One row per payout. Cumulative gross is carried so a mentor statement does not have to re-sum the year, and so the threshold test is cheap.';

alter table public.payouts
  add column if not exists tds_paise int not null default 0 check (tds_paise >= 0),
  add column if not exists net_paise int;

comment on column public.payouts.net_paise is
  'amount_paise is GROSS. net = gross - tds, and that is what the aggregator actually sends. Both are recorded so a statement can show the deduction.';

-- ── Reconciliation ────────────────────────────────────────────────────
create table public.reconciliation_runs (
  id            uuid primary key default gen_random_uuid(),
  run_date      date not null,
  gateway       text not null default 'razorpay',

  compared      int not null default 0 check (compared >= 0),
  matched       int not null default 0 check (matched >= 0),
  discrepancies int not null default 0 check (discrepancies >= 0),

  status        text not null default 'running'
                check (status in ('running','clean','discrepancies_found','failed')),
  error         text,

  started_at    timestamptz not null default now(),
  finished_at   timestamptz,

  -- Re-running a day replaces nothing; it is one run per day per gateway.
  unique (run_date, gateway)
);

comment on table public.reconciliation_runs is
  'One run per date per gateway. `clean` for one full day is one of the four go-live gates.';

create table public.reconciliation_discrepancies (
  id                uuid primary key default gen_random_uuid(),
  run_id            uuid not null references public.reconciliation_runs(id) on delete cascade,

  -- Nullable: a phantom order exists on our side with no counterpart, and
  -- an unknown gateway order exists on theirs with none on ours.
  order_id          uuid references public.payment_orders(id) on delete set null,
  gateway_order_id  text,

  kind              text not null
                    check (kind in ('missed_webhook','phantom_order',
                                    'amount_mismatch','unrecorded_refund')),

  our_state         text,
  their_state       text,
  our_amount_paise  integer,
  their_amount_paise integer,

  status            text not null default 'open'
                    check (status in ('open','escalated','resolved')),

  resolved_by       uuid references public.profiles(id),
  resolution        text,
  resolved_at       timestamptz,
  escalated_at      timestamptz,

  created_at        timestamptz not null default now(),

  -- Re-running the same day must not pile up duplicates.
  unique (run_id, kind, gateway_order_id)
);

create index idx_discrepancies_open on public.reconciliation_discrepancies (created_at)
  where status in ('open','escalated');

comment on table public.reconciliation_discrepancies is
  'A report, not an instruction. Nothing here changes money state - an admin resolves each one explicitly, with a reason, and it is audited.';

-- ═══════════════════════════════════════════════════════════════════════
--  RLS
-- ═══════════════════════════════════════════════════════════════════════
alter table public.tax_identity                  enable row level security;
alter table public.tax_rates                     enable row level security;
alter table public.tds_ledger                    enable row level security;
alter table public.reconciliation_runs           enable row level security;
alter table public.reconciliation_discrepancies  enable row level security;

-- Rates are printed on invoices; there is nothing to hide and a learner
-- questioning a tax line should be able to see it.
create policy tax_rates_read on public.tax_rates
  for select using (true);
create policy tax_identity_read on public.tax_identity
  for select using (true);

-- A mentor sees their own deductions. Somebody else's are none of their
-- business.
create policy tds_own on public.tds_ledger
  for select using (mentor_id = auth.uid() or public.is_admin());

create policy recon_runs_admin on public.reconciliation_runs
  for select using (public.is_admin());
create policy recon_discrepancies_admin on public.reconciliation_discrepancies
  for select using (public.is_admin());

-- ═══════════════════════════════════════════════════════════════════════
--  Rate lookup. One function, used by everything, so there is exactly one
--  place that decides which rate applies on a given date.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.current_tax_rate(p_kind text, p_on date default current_date)
returns public.tax_rates
language sql stable security definer set search_path = public
as $$
  select * from public.tax_rates
  where kind = p_kind
    and effective_from <= p_on
    and (effective_to is null or effective_to > p_on)
  order by effective_from desc
  limit 1;
$$;

-- The Indian financial year containing a date: April to March.
create or replace function public.financial_year_of(p_on date default current_date)
returns text
language sql immutable
as $$
  select case when extract(month from p_on) >= 4
    then extract(year from p_on)::text || '-' || right((extract(year from p_on) + 1)::text, 2)
    else (extract(year from p_on) - 1)::text || '-' || right(extract(year from p_on)::text, 2)
  end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ISSUE AN INVOICE, WITH TAX.
--
--  Redefined from 019. Everything about the gapless series is unchanged —
--  the number still comes from a row lock rather than max()+1, because
--  that is the part that breaks under concurrency. What is added is the
--  tax decomposition.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.issue_invoice(p_order_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_fy      text;
  v_number  int;
  v_label   text;
  v_id      uuid;
  v_rate    public.tax_rates%rowtype;
  v_ident   public.tax_identity%rowtype;
  v_taxable integer;
  v_tax     integer;
  v_bps     int := 0;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.status not in ('paid_held','released','partially_refunded','refunded') then
    raise exception 'CONFLICT: an invoice follows payment, not precedes it';
  end if;

  select id into v_id from public.invoices where order_id = p_order_id;
  if v_id is not null then
    return json_build_object('invoice_id', v_id, 'created', false);
  end if;

  v_fy := public.financial_year_of(current_date);

  select * into v_rate from public.current_tax_rate('gst');
  select * into v_ident from public.tax_identity where id;

  -- Tax-INCLUSIVE decomposition, in integer paise, with the remainder
  -- going to tax so that taxable + tax = amount exactly. Computing tax as
  -- a separate rounded product is how a one-paise gap appears on a
  -- thousand invoices.
  --
  -- ⚠️  THE ::bigint CAST IS LOAD-BEARING. amount_paise is int4, and
  --     amount_paise * 10000 overflows it above 214,748 paise — ₹2,148.
  --     A ₹7,000 professional group is well past that, so without the
  --     cast the first large invoice raises an integer-overflow error
  --     rather than issuing.
  v_bps     := coalesce(v_rate.rate_bps, 0);
  v_taxable := (v_order.amount_paise::bigint * 10000) / (10000 + v_bps);
  v_tax     := v_order.amount_paise - v_taxable;

  insert into public.invoice_series (financial_year, last_number)
  values (v_fy, 0) on conflict (financial_year) do nothing;

  -- The lock is what makes the series gapless.
  update public.invoice_series
     set last_number = last_number + 1
   where financial_year = v_fy
  returning last_number into v_number;

  v_label := 'MP/' || v_fy || '/' || lpad(v_number::text, 6, '0');

  insert into public.invoices
    (order_id, financial_year, number, invoice_number, learner_id,
     amount_paise, platform_fee_paise,
     taxable_value_paise, tax_rate_bps, tax_amount_paise, sac_code, gstin)
  values
    (p_order_id, v_fy, v_number, v_label, v_order.learner_id,
     v_order.amount_paise, v_order.platform_fee_paise,
     v_taxable, v_bps, v_tax, v_rate.code, v_ident.gstin)
  returning id into v_id;

  return json_build_object('invoice_id', v_id, 'invoice_number', v_label,
                           'taxable_value_paise', v_taxable,
                           'tax_rate_bps', v_bps, 'tax_amount_paise', v_tax,
                           'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  TDS ON A PAYOUT.
--
--  Nothing is deducted below the annual threshold, and the statement says
--  so explicitly rather than showing a silent zero — a mentor who sees a
--  blank TDS line assumes an error.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.compute_payout_tds(
  p_mentor_id uuid,
  p_gross_paise integer
)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_rate       public.tax_rates%rowtype;
  v_fy         text := public.financial_year_of(current_date);
  v_cumulative bigint;
  v_tds        integer := 0;
  v_crossed    boolean;
begin
  select * into v_rate from public.current_tax_rate('tds');
  if v_rate.id is null then
    return json_build_object('tds_paise', 0, 'reason', 'no TDS rate configured',
                             'threshold_crossed', false);
  end if;

  select coalesce(max(cumulative_gross_paise), 0) into v_cumulative
  from public.tds_ledger where mentor_id = p_mentor_id and financial_year = v_fy;

  v_crossed := (v_cumulative + p_gross_paise) > coalesce(v_rate.threshold_paise, 0);

  if v_crossed then
    -- ::bigint again: gross * rate_bps overflows int4 well below the size
    -- of a realistic quarterly payout.
    v_tds := (p_gross_paise::bigint * v_rate.rate_bps) / 10000;
  end if;

  return json_build_object(
    'tds_paise', v_tds,
    'gross_paise', p_gross_paise,
    'net_paise', p_gross_paise - v_tds,
    'section', v_rate.code,
    'rate_bps', v_rate.rate_bps,
    'threshold_paise', v_rate.threshold_paise,
    'cumulative_gross_paise', v_cumulative + p_gross_paise,
    'financial_year', v_fy,
    'threshold_crossed', v_crossed,
    'reason', case when v_crossed then 'cumulative payouts have crossed the annual threshold'
                   else 'cumulative payouts are below the annual threshold - no deduction' end);
end;
$$;

comment on function public.compute_payout_tds is
  'Below threshold returns zero WITH a reason. A blank TDS line reads as a bug to the mentor looking at it.';

-- Apply it when a payout is prepared. Separate from release_payout so the
-- deduction is testable on its own and so a payout created by any path
-- gets the same treatment.
create or replace function public.apply_payout_tds(p_payout_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payout public.payouts%rowtype;
  v_calc   json;
  v_tds    integer;
  v_fy     text := public.financial_year_of(current_date);
begin
  select * into v_payout from public.payouts where id = p_payout_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such payout';
  end if;

  -- One ledger row per payout, enforced by the unique constraint. Asking
  -- twice is a no-op rather than a double deduction.
  if exists (select 1 from public.tds_ledger where payout_id = p_payout_id) then
    return json_build_object('payout_id', p_payout_id, 'applied', false,
                             'tds_paise', v_payout.tds_paise);
  end if;

  v_calc := public.compute_payout_tds(v_payout.mentor_id, v_payout.amount_paise);
  v_tds  := (v_calc->>'tds_paise')::integer;

  insert into public.tds_ledger
    (mentor_id, payout_id, financial_year, gross_paise, tds_paise,
     section, rate_bps, cumulative_gross_paise)
  values
    (v_payout.mentor_id, p_payout_id, v_fy, v_payout.amount_paise, v_tds,
     coalesce(v_calc->>'section', 'none'), coalesce((v_calc->>'rate_bps')::int, 0),
     (v_calc->>'cumulative_gross_paise')::bigint);

  update public.payouts
     set tds_paise = v_tds,
         net_paise = amount_paise - v_tds
   where id = p_payout_id;

  return json_build_object('payout_id', p_payout_id, 'applied', true,
                           'tds_paise', v_tds,
                           'net_paise', v_payout.amount_paise - v_tds,
                           'threshold_crossed', (v_calc->>'threshold_crossed')::boolean);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  REFUND, WITH PROPORTIONAL TAX REVERSAL.
--
--  A partial refund reverses tax in PROPORTION, never in full. Reversing
--  the whole tax on a partial refund overstates the reversal, and it is
--  found at filing rather than by you.
--
--  Redefined from 019 rather than patched afterwards, because credit
--  notes are immutable the instant they exist — the tax has to be in the
--  INSERT. Writing it later would mean standing the immutability trigger
--  down, and a financial document that can be edited under the right
--  circumstances is not immutable.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.request_refund(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason   text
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
begin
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

  insert into public.refunds (order_id, amount_paise, reason, requested_by)
  values (p_order_id, p_amount_paise, p_reason, v_uid)
  returning id into v_refund;

  select * into v_invoice from public.invoices where order_id = p_order_id;
  if found then
    v_fy := v_invoice.financial_year;
    insert into public.invoice_series (financial_year, last_number)
    values (v_fy, 0) on conflict (financial_year) do nothing;

    select coalesce(max(number), 0) + 1 into v_number
    from public.credit_notes where financial_year = v_fy;

    v_label := 'MP/CN/' || v_fy || '/' || lpad(v_number::text, 6, '0');

    -- Same inclusive decomposition as the invoice, applied to the
    -- refunded amount. Proportional by construction, and exact in paise.
    -- ::bigint for the same overflow reason as issue_invoice.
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
                       'tax_reversed_paise', coalesce(v_tax, 0))::jsonb);

  return json_build_object('refund_id', v_refund, 'amount_paise', p_amount_paise,
                           'credit_note', v_label,
                           'tax_reversed_paise', coalesce(v_tax, 0));
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RECONCILIATION.
--
--  The caller fetches the aggregator's settlement report and passes it in
--  as JSON: [{gateway_order_id, status, amount_paise, refunded_paise}].
--  This function compares, records and reports.
--
--  ⚠️  IT DOES NOT WRITE TO payment_orders, payouts, refunds OR invoices.
--      Read the body: there is not one UPDATE against a money table, and
--      that absence is the feature. An automated correction in the wrong
--      direction turns a reporting problem into a financial one.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.run_reconciliation(
  p_run_date date,
  p_gateway  text,
  p_rows     jsonb
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_run       uuid;
  v_compared  int := 0;
  v_matched   int := 0;
  v_diff      int := 0;
  v_row       jsonb;
  v_order     public.payment_orders%rowtype;
  v_their     text;
  v_their_amt integer;
  v_their_ref integer;
  v_kind      text;
begin
  insert into public.reconciliation_runs (run_date, gateway)
  values (p_run_date, p_gateway)
  on conflict (run_date, gateway) do update
    set status = 'running', started_at = now(), finished_at = null,
        compared = 0, matched = 0, discrepancies = 0, error = null
  returning id into v_run;

  -- Clear the previous attempt for this day so a re-run is idempotent
  -- rather than cumulative. Discrepancies are a report; regenerating the
  -- report is safe precisely because it changes nothing else.
  delete from public.reconciliation_discrepancies where run_id = v_run;

  -- ── Their side, compared against ours ───────────────────────────────
  for v_row in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    v_compared  := v_compared + 1;
    v_their     := v_row->>'status';
    v_their_amt := nullif(v_row->>'amount_paise', '')::integer;
    v_their_ref := coalesce(nullif(v_row->>'refunded_paise', '')::integer, 0);
    v_kind      := null;

    select * into v_order from public.payment_orders
    where gateway_order_id = v_row->>'gateway_order_id';

    if not found then
      -- They have an order we have never heard of.
      v_kind := 'missed_webhook';
    elsif v_their_amt is not null and v_their_amt <> v_order.amount_paise then
      v_kind := 'amount_mismatch';
    elsif v_their in ('captured','paid') and v_order.status in ('created','attempted') then
      v_kind := 'missed_webhook';
    elsif v_their_ref > coalesce(v_order.refunded_paise, 0) then
      v_kind := 'unrecorded_refund';
    end if;

    if v_kind is null then
      v_matched := v_matched + 1;
    else
      insert into public.reconciliation_discrepancies
        (run_id, order_id, gateway_order_id, kind, our_state, their_state,
         our_amount_paise, their_amount_paise)
      values
        (v_run, v_order.id, v_row->>'gateway_order_id', v_kind,
         v_order.status, v_their, v_order.amount_paise, v_their_amt)
      on conflict (run_id, kind, gateway_order_id) do nothing;
      v_diff := v_diff + 1;
    end if;
  end loop;

  -- ── Our side: anything we think is settled that they have no record of ──
  for v_order in
    select o.* from public.payment_orders o
    where o.status in ('paid_held','released')
      and o.gateway = p_gateway
      and o.gateway_order_id is not null
      and o.created_at::date <= p_run_date
      and not exists (
        select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r
        where r->>'gateway_order_id' = o.gateway_order_id
      )
  loop
    v_compared := v_compared + 1;
    insert into public.reconciliation_discrepancies
      (run_id, order_id, gateway_order_id, kind, our_state, their_state,
       our_amount_paise, their_amount_paise)
    values
      (v_run, v_order.id, v_order.gateway_order_id, 'phantom_order',
       v_order.status, null, v_order.amount_paise, null)
    on conflict (run_id, kind, gateway_order_id) do nothing;
    v_diff := v_diff + 1;
  end loop;

  update public.reconciliation_runs
     set compared = v_compared, matched = v_matched, discrepancies = v_diff,
         status = case when v_diff = 0 then 'clean' else 'discrepancies_found' end,
         finished_at = now()
   where id = v_run;

  return json_build_object('run_id', v_run, 'compared', v_compared,
                           'matched', v_matched, 'discrepancies', v_diff,
                           'status', case when v_diff = 0 then 'clean' else 'discrepancies_found' end);
end;
$$;

comment on function public.run_reconciliation is
  'Reads and reports. There is deliberately no UPDATE against payment_orders, payouts, refunds or invoices in this body - an automated correction in the wrong direction turns a reporting problem into a financial one.';

-- ── Resolving a discrepancy is a human act, with a reason, audited ────
create or replace function public.resolve_discrepancy(
  p_id         uuid,
  p_resolution text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_disc public.reconciliation_discrepancies%rowtype;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_resolution is null or length(trim(p_resolution)) < 10 then
    raise exception 'REASON_REQUIRED: say what you checked and what you did';
  end if;

  select * into v_disc from public.reconciliation_discrepancies where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such discrepancy';
  end if;
  if v_disc.status = 'resolved' then
    raise exception 'CONFLICT: already resolved';
  end if;

  update public.reconciliation_discrepancies
     set status = 'resolved', resolved_by = v_uid,
         resolution = p_resolution, resolved_at = now()
   where id = p_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, 'admin', 'reconciliation.resolved', 'reconciliation_discrepancy',
     p_id::text, p_resolution,
     json_build_object('kind', v_disc.kind, 'order_id', v_disc.order_id,
                       'our_state', v_disc.our_state,
                       'their_state', v_disc.their_state)::jsonb);

  return json_build_object('id', p_id, 'status', 'resolved');
end;
$$;

-- ── Escalation: 48 hours unresolved is a problem, not a backlog ───────
create or replace function public.escalate_stale_discrepancies(p_hours int default 48)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  update public.reconciliation_discrepancies
     set status = 'escalated', escalated_at = now()
   where status = 'open'
     and created_at < now() - make_interval(hours => p_hours);

  get diagnostics v_count = row_count;

  if v_count > 0 then
    insert into public.audit_log
      (actor_id, actor_role, action, entity_type, entity_id, metadata)
    values
      (null, 'system', 'reconciliation.escalated', 'reconciliation_discrepancy',
       'sweep', json_build_object('count', v_count, 'older_than_hours', p_hours)::jsonb);
  end if;

  return json_build_object('escalated', v_count);
end;
$$;

-- ── Flags ─────────────────────────────────────────────────────────────
insert into public.feature_flags (key, enabled, description) values
  ('enableTaxOnInvoices', false, 'Print GST and deduct TDS. Off until a CA confirms the rates.'),
  ('enableReconciliation', false, 'Daily ledger comparison with the aggregator.')
on conflict (key) do nothing;
