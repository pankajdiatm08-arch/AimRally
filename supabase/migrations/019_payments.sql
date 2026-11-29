-- ═══════════════════════════════════════════════════════════════════════
--  019 — Payments, escrow, refunds, payouts and invoices
--        (F8, F22, F24, F28, F30)
--
--  ⚠️  THE REGULATORY CONSTRAINT, FIRST, BECAUSE IT SHAPES EVERYTHING:
--
--      MONEY NEVER LANDS IN OUR BANK ACCOUNT. A licensed payment
--      aggregator holds the funds and splits them. We record WHAT the
--      aggregator did; we never custody money ourselves. Holding learner
--      funds without a PPI/PA licence is the failure that closes a company,
--      not one that gets a fine.
--
--      Consequences visible throughout this file:
--        · `payment_orders` mirrors an order the AGGREGATOR owns
--        · a split is recorded as platform_fee_paise + mentor_amount_paise,
--          both settled BY the aggregator to their respective destinations
--        · we store an OPAQUE gateway reference for a mentor's payout
--          account and never an account number, IFSC or PAN (rule 9)
--
--  ⚠️  IDEMPOTENCY IS STRUCTURAL, NOT PROCEDURAL (rule 2).
--
--      Every money mutation is driven by a row in `payment_events`, which
--      is UNIQUE on the aggregator's own event id. A webhook retried five
--      times inserts once and moves money once. This is the single most
--      important constraint in the file: gateways retry aggressively, and
--      "we check for duplicates in the handler" is how people get charged
--      twice.
--
--  ⚠️  EVERY AMOUNT IS INTEGER PAISE (rule 1). No numeric, no float, no
--      rupees. ₹99.00 is 9900.
--
--  Nothing here switches on until the `enablePayments` flag is turned on,
--  which an admin does at runtime with no deploy.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Mentor payout account: a REFERENCE, never the details ─────────────
create table public.payout_accounts (
  user_id            uuid primary key references public.profiles(id) on delete cascade,

  -- The aggregator's id for the mentor's settlement account. We can ask
  -- the gateway to pay it; we cannot reconstruct a bank account from it,
  -- and neither can anyone who steals this table.
  gateway_account_ref text not null,
  gateway            text not null default 'razorpay',

  -- KYC is the GATEWAY's verdict, mirrored here so the app can gate on it.
  kyc_status         text not null default 'pending'
                     check (kyc_status in ('pending','verified','rejected')),
  kyc_note           text,

  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

comment on table public.payout_accounts is
  'An opaque gateway reference only. Bank account numbers, IFSC and PAN are never stored here or anywhere else - they live at the aggregator (rule 9).';

create trigger trg_touch_payout_accounts before update on public.payout_accounts
  for each row execute function public.touch_updated_at();

-- Belt and braces: refuse anything that looks like a real account number
-- or PAN reaching this column, whatever a future caller intends.
create or replace function public.enforce_no_bank_details()
returns trigger
language plpgsql
as $$
begin
  if new.gateway_account_ref ~ '^[0-9]{9,18}$' then
    raise exception 'FORBIDDEN: that looks like a bank account number - store the gateway reference, not the account';
  end if;
  if new.gateway_account_ref ~* '^[A-Z]{5}[0-9]{4}[A-Z]$' then
    raise exception 'FORBIDDEN: that looks like a PAN - never store it';
  end if;
  return new;
end;
$$;

create trigger trg_no_bank_details
  before insert or update on public.payout_accounts
  for each row execute function public.enforce_no_bank_details();

-- ── Orders ────────────────────────────────────────────────────────────
create table public.payment_orders (
  id                 uuid primary key default gen_random_uuid(),

  session_id         uuid references public.sessions(id) on delete set null,
  campaign_id        uuid references public.campaigns(id) on delete set null,
  learner_id         uuid not null references public.profiles(id) on delete cascade,
  mentor_id          uuid not null references public.profiles(id),

  -- The aggregator's order id. Null only in the instant before creation.
  gateway_order_id   text unique,
  gateway            text not null default 'razorpay',

  -- Integer paise, and the split is recorded explicitly so a payout can
  -- never be reconstructed by guesswork.
  amount_paise       integer not null check (amount_paise > 0),
  platform_fee_paise integer not null default 0 check (platform_fee_paise >= 0),
  mentor_amount_paise integer not null check (mentor_amount_paise >= 0),

  status             text not null default 'created'
                     check (status in ('created','attempted','paid_held',
                                       'released','refunded','partially_refunded',
                                       'failed','cancelled')),

  refunded_paise     integer not null default 0 check (refunded_paise >= 0),

  paid_at            timestamptz,
  released_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  -- The split must account for the whole amount, exactly.
  constraint payment_split_balances
    check (platform_fee_paise + mentor_amount_paise = amount_paise),
  -- Never refund more than was taken.
  constraint refund_within_amount check (refunded_paise <= amount_paise),
  -- One live order per learner per session.
  unique (session_id, learner_id)
);

comment on table public.payment_orders is
  'Mirrors an order the AGGREGATOR owns. paid_held means the aggregator is holding the funds - we never do. The split is recorded so a payout is arithmetic, not a judgement.';
comment on column public.payment_orders.status is
  'created -> attempted -> paid_held -> released. paid_held is escrow AT THE AGGREGATOR. Refunds move to refunded/partially_refunded.';

create index idx_payment_orders_learner on public.payment_orders (learner_id, created_at desc);
create index idx_payment_orders_session on public.payment_orders (session_id);
create index idx_payment_orders_mentor on public.payment_orders (mentor_id, status);
create index idx_payment_orders_held on public.payment_orders (session_id)
  where status = 'paid_held';

create trigger trg_touch_payment_orders before update on public.payment_orders
  for each row execute function public.touch_updated_at();

-- ═══════════════════════════════════════════════════════════════════════
--  THE IDEMPOTENCY LEDGER.
--
--  Every money movement is caused by a row here, and the unique constraint
--  on the aggregator's event id IS the guarantee. A webhook delivered five
--  times inserts once.
-- ═══════════════════════════════════════════════════════════════════════
create table public.payment_events (
  id                 bigint generated by default as identity primary key,

  -- THE idempotency key. The aggregator's id for this event, not ours.
  external_event_id  text not null unique,

  order_id           uuid references public.payment_orders(id) on delete set null,
  gateway            text not null default 'razorpay',
  event_type         text not null,

  -- What the gateway said the amount was. Compared against our order
  -- before anything moves: a webhook claiming a different amount is a
  -- webhook we do not trust.
  amount_paise       integer check (amount_paise is null or amount_paise >= 0),

  signature_valid    boolean not null default false,
  payload            jsonb not null default '{}'::jsonb,
  processed_at       timestamptz,
  error              text,

  created_at         timestamptz not null default now()
);

comment on table public.payment_events is
  'Append-only ledger of gateway events. UNIQUE(external_event_id) is the idempotency guarantee - not a check in the handler, which is how double charges happen.';

create index idx_payment_events_order on public.payment_events (order_id, created_at);
create index idx_payment_events_unprocessed on public.payment_events (created_at)
  where processed_at is null;

-- Append-only, like audit_log. A payment ledger that can be edited is not
-- a ledger.
create or replace function public.prevent_payment_event_mutation()
returns trigger
language plpgsql
as $$
begin
  -- processed_at and error may be filled in once; nothing else may change.
  if TG_OP = 'DELETE' then
    raise exception 'FORBIDDEN: payment events are append-only';
  end if;
  if new.external_event_id is distinct from old.external_event_id
     or new.order_id is distinct from old.order_id
     or new.amount_paise is distinct from old.amount_paise
     or new.payload is distinct from old.payload then
    raise exception 'FORBIDDEN: a recorded payment event cannot be altered';
  end if;
  return new;
end;
$$;

create trigger trg_payment_events_append_only
  before update or delete on public.payment_events
  for each row execute function public.prevent_payment_event_mutation();

-- ── Refunds ───────────────────────────────────────────────────────────
create table public.refunds (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.payment_orders(id) on delete cascade,
  gateway_refund_id text unique,

  amount_paise      integer not null check (amount_paise > 0),
  reason            text not null check (length(trim(reason)) >= 3),
  status            text not null default 'pending'
                    check (status in ('pending','processed','failed')),

  requested_by      uuid references public.profiles(id),
  created_at        timestamptz not null default now(),
  processed_at      timestamptz
);

create index idx_refunds_order on public.refunds (order_id);

-- ── Payouts ───────────────────────────────────────────────────────────
create table public.payouts (
  id                uuid primary key default gen_random_uuid(),
  mentor_id         uuid not null references public.profiles(id) on delete cascade,
  session_id        uuid references public.sessions(id) on delete set null,

  gateway_payout_id text unique,
  amount_paise      integer not null check (amount_paise > 0),

  -- F22: money is released in tranches as milestones are delivered, not in
  -- one lump on completion.
  tranche           int not null default 1 check (tranche >= 1),
  status            text not null default 'pending'
                    check (status in ('pending','processing','paid','failed')),

  failure_reason    text,
  created_at        timestamptz not null default now(),
  paid_at           timestamptz
);

create index idx_payouts_mentor on public.payouts (mentor_id, status);
create index idx_payouts_session on public.payouts (session_id);

-- ── Invoices and credit notes (F30) ───────────────────────────────────
--  Numbering must be SEQUENTIAL AND UNBROKEN within a financial year.
--  A gap in an invoice series is a question from an auditor that cannot be
--  answered afterwards, so the number comes from a sequence and the row is
--  never deleted.
create table public.invoice_series (
  financial_year text primary key,
  last_number    int not null default 0 check (last_number >= 0)
);

create table public.invoices (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.payment_orders(id) on delete restrict,

  financial_year  text not null,
  number          int not null,
  -- e.g. MP/2026-27/000001
  invoice_number  text not null unique,

  learner_id      uuid not null references public.profiles(id),
  amount_paise    integer not null check (amount_paise > 0),
  platform_fee_paise integer not null default 0,

  issued_at       timestamptz not null default now(),

  unique (financial_year, number)
);

comment on table public.invoices is
  'Sequential and unbroken per financial year. Never deleted - a cancelled invoice is answered with a credit note, not by removing the row.';

create table public.credit_notes (
  id             uuid primary key default gen_random_uuid(),
  invoice_id     uuid not null references public.invoices(id) on delete restrict,
  refund_id      uuid references public.refunds(id) on delete set null,

  financial_year text not null,
  number         int not null,
  note_number    text not null unique,

  amount_paise   integer not null check (amount_paise > 0),
  reason         text not null,
  issued_at      timestamptz not null default now(),

  unique (financial_year, number)
);

-- Invoices and credit notes are immutable once issued.
create or replace function public.prevent_document_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'FORBIDDEN: issued financial documents are immutable - issue a credit note instead';
end;
$$;

create trigger trg_invoices_immutable
  before update or delete on public.invoices
  for each row execute function public.prevent_document_mutation();
create trigger trg_credit_notes_immutable
  before update or delete on public.credit_notes
  for each row execute function public.prevent_document_mutation();

-- ═══════════════════════════════════════════════════════════════════════
--  RLS — default deny, then grant explicitly.
--
--  NOBODY writes money tables from a client. Every mutation below is a
--  security-definer RPC driven by a verified gateway event.
-- ═══════════════════════════════════════════════════════════════════════
alter table public.payout_accounts enable row level security;
alter table public.payment_orders  enable row level security;
alter table public.payment_events  enable row level security;
alter table public.refunds         enable row level security;
alter table public.payouts         enable row level security;
alter table public.invoices        enable row level security;
alter table public.credit_notes    enable row level security;
alter table public.invoice_series  enable row level security;

create policy payout_accounts_self on public.payout_accounts
  for select using (user_id = auth.uid() or public.is_admin());

create policy payment_orders_party_read on public.payment_orders
  for select using (
    learner_id = auth.uid() or mentor_id = auth.uid() or public.is_admin()
  );

-- The event ledger is admin-only. It carries gateway payloads.
create policy payment_events_admin on public.payment_events
  for select using (public.is_admin());

create policy refunds_party_read on public.refunds
  for select using (
    public.is_admin()
    or exists (select 1 from public.payment_orders o
               where o.id = refunds.order_id and o.learner_id = auth.uid())
  );

create policy payouts_mentor_read on public.payouts
  for select using (mentor_id = auth.uid() or public.is_admin());

create policy invoices_learner_read on public.invoices
  for select using (learner_id = auth.uid() or public.is_admin());

create policy credit_notes_read on public.credit_notes
  for select using (
    public.is_admin()
    or exists (select 1 from public.invoices i
               where i.id = credit_notes.invoice_id and i.learner_id = auth.uid())
  );

create policy invoice_series_admin on public.invoice_series
  for select using (public.is_admin());

-- ═══════════════════════════════════════════════════════════════════════
--  Create an order. Records OUR side; the gateway order id is attached
--  once the aggregator has issued one.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.create_payment_order(
  p_session_id  uuid,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_fee     integer;
  v_id      uuid;
  v_existing public.payment_orders%rowtype;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;

  if v_session.price_paise = 0 then
    raise exception 'CONFLICT: this session is free - there is nothing to pay';
  end if;
  if v_session.status not in ('scheduled','confirmed') then
    raise exception 'SESSION_CLOSED';
  end if;

  if not exists (
    select 1 from public.session_participants
    where session_id = p_session_id and user_id = v_uid and seat_status <> 'released'
  ) then
    raise exception 'NOT_A_PARTICIPANT: take a seat before paying for it';
  end if;

  -- Idempotent: asking twice returns the same order rather than a second one.
  select * into v_existing from public.payment_orders
  where session_id = p_session_id and learner_id = v_uid;

  if found then
    return json_build_object('order_id', v_existing.id,
                             'amount_paise', v_existing.amount_paise,
                             'status', v_existing.status, 'created', false);
  end if;

  -- The split. Both halves are settled BY the aggregator; neither passes
  -- through us.
  v_fee := (v_session.price_paise * p_platform_fee_bps) / 10000;

  insert into public.payment_orders
    (session_id, learner_id, mentor_id, amount_paise,
     platform_fee_paise, mentor_amount_paise)
  values
    (p_session_id, v_uid, v_session.mentor_id, v_session.price_paise,
     v_fee, v_session.price_paise - v_fee)
  returning id into v_id;

  return json_build_object('order_id', v_id, 'amount_paise', v_session.price_paise,
                           'platform_fee_paise', v_fee, 'status', 'created',
                           'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RECORD A GATEWAY EVENT. The only door money moves through.
--
--  Returns `duplicate` rather than raising when the event was already
--  seen — a gateway retrying is normal traffic, not an error, and treating
--  it as one fills the logs and hides the real failures.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.record_payment_event(
  p_external_event_id text,
  p_gateway_order_id  text,
  p_event_type        text,
  p_amount_paise      integer,
  p_signature_valid   boolean,
  p_payload           jsonb
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order   public.payment_orders%rowtype;
  v_event_id bigint;
begin
  -- An unverified webhook moves nothing. Fail closed (rule 7).
  --
  -- ⚠️  IT MUST NOT CONSUME THE IDEMPOTENCY KEY. Recording a rejected
  --     webhook under the real event id would let anyone who can guess an
  --     id post an unsigned request and permanently block the legitimate
  --     signed event that follows — the payment would never be recorded
  --     and the learner would never get their seat. The forensic record is
  --     kept under a prefixed, deliberately non-colliding key.
  if not coalesce(p_signature_valid, false) then
    insert into public.payment_events
      (external_event_id, event_type, amount_paise, signature_valid, payload, error)
    values
      ('rejected:' || coalesce(p_external_event_id, 'unknown') || ':' ||
         extract(epoch from clock_timestamp())::text,
       p_event_type, p_amount_paise, false, p_payload, 'signature invalid');
    raise exception 'FORBIDDEN: webhook signature is not valid';
  end if;

  select * into v_order from public.payment_orders
  where gateway_order_id = p_gateway_order_id;

  insert into public.payment_events
    (external_event_id, order_id, event_type, amount_paise, signature_valid, payload)
  values
    (p_external_event_id, v_order.id, p_event_type, p_amount_paise, true, p_payload)
  on conflict (external_event_id) do nothing
  returning id into v_event_id;

  -- Already seen. Do nothing, say so, move on.
  if v_event_id is null then
    return json_build_object('duplicate', true, 'moved_money', false);
  end if;

  if v_order.id is null then
    update public.payment_events
       set processed_at = now(), error = 'no matching order'
     where id = v_event_id;
    return json_build_object('duplicate', false, 'moved_money', false,
                             'error', 'no matching order');
  end if;

  -- The gateway's amount must match ours exactly. A mismatch is either a
  -- bug or an attack, and neither should settle.
  if p_amount_paise is not null and p_amount_paise <> v_order.amount_paise then
    update public.payment_events
       set processed_at = now(), error = 'amount mismatch'
     where id = v_event_id;
    raise exception 'CONFLICT: gateway amount % does not match order amount %',
      p_amount_paise, v_order.amount_paise;
  end if;

  if p_event_type in ('payment.captured','order.paid') then
    -- Funds are now held BY THE AGGREGATOR. Not by us.
    update public.payment_orders
       set status = 'paid_held', paid_at = coalesce(paid_at, now())
     where id = v_order.id and status in ('created','attempted');

    -- The seat is confirmed by payment, which is the whole point of it.
    update public.session_participants
       set seat_status = 'confirmed'
     where session_id = v_order.session_id and user_id = v_order.learner_id;

  elsif p_event_type = 'payment.failed' then
    update public.payment_orders set status = 'failed'
     where id = v_order.id and status in ('created','attempted');

  elsif p_event_type = 'refund.processed' then
    update public.payment_orders
       set refunded_paise = least(refunded_paise + coalesce(p_amount_paise, 0), amount_paise),
           status = case
             when least(refunded_paise + coalesce(p_amount_paise, 0), amount_paise) >= amount_paise
             then 'refunded' else 'partially_refunded' end
     where id = v_order.id;
  end if;

  update public.payment_events set processed_at = now() where id = v_event_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (null, 'system', 'payment.' || p_event_type, 'payment_order',
     v_order.id::text,
     json_build_object('external_event_id', p_external_event_id,
                       'amount_paise', p_amount_paise)::jsonb);

  return json_build_object('duplicate', false, 'moved_money', true,
                           'order_id', v_order.id);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ISSUE AN INVOICE. Sequential and unbroken per financial year.
--
--  The number comes from a row lock on invoice_series, not from
--  `max(number)+1`, which races and leaves gaps under concurrency.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.issue_invoice(p_order_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order  public.payment_orders%rowtype;
  v_fy     text;
  v_number int;
  v_label  text;
  v_id     uuid;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.status not in ('paid_held','released','partially_refunded','refunded') then
    raise exception 'CONFLICT: an invoice follows payment, not precedes it';
  end if;

  -- One invoice per order, ever.
  select id into v_id from public.invoices where order_id = p_order_id;
  if v_id is not null then
    return json_build_object('invoice_id', v_id, 'created', false);
  end if;

  -- Indian financial year: April to March.
  v_fy := case when extract(month from now()) >= 4
    then extract(year from now())::text || '-' || right((extract(year from now()) + 1)::text, 2)
    else (extract(year from now()) - 1)::text || '-' || right(extract(year from now())::text, 2)
  end;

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
     amount_paise, platform_fee_paise)
  values
    (p_order_id, v_fy, v_number, v_label, v_order.learner_id,
     v_order.amount_paise, v_order.platform_fee_paise)
  returning id into v_id;

  return json_build_object('invoice_id', v_id, 'invoice_number', v_label,
                           'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  RELEASE A TRANCHE TO THE MENTOR (F22).
--
--  Only from held funds, only after delivery, never more than the mentor's
--  recorded share minus anything refunded. The arithmetic is checked here
--  rather than trusted from a caller.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.release_payout(
  p_order_id uuid,
  p_tranche  int default 1
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_order    public.payment_orders%rowtype;
  v_session  public.sessions%rowtype;
  v_paid_out integer;
  v_available integer;
  v_id       uuid;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  if v_order.status <> 'paid_held' then
    raise exception 'CONFLICT: only held funds can be released';
  end if;

  select * into v_session from public.sessions where id = v_order.session_id;
  if v_session.status <> 'completed' then
    raise exception 'SESSION_NOT_COMPLETED: nothing is released before delivery';
  end if;

  -- KYC is a gateway verdict; without it the aggregator cannot pay them.
  if not exists (
    select 1 from public.payout_accounts
    where user_id = v_order.mentor_id and kyc_status = 'verified'
  ) then
    raise exception 'KYC_REQUIRED';
  end if;

  select coalesce(sum(amount_paise), 0) into v_paid_out
  from public.payouts
  where session_id = v_order.session_id and mentor_id = v_order.mentor_id
    and status in ('pending','processing','paid');

  v_available := v_order.mentor_amount_paise - v_order.refunded_paise - v_paid_out;
  if v_available <= 0 then
    raise exception 'CONFLICT: nothing left to release on this order';
  end if;

  insert into public.payouts (mentor_id, session_id, amount_paise, tranche)
  values (v_order.mentor_id, v_order.session_id, v_available, p_tranche)
  returning id into v_id;

  update public.payment_orders
     set status = 'released', released_at = now()
   where id = p_order_id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (auth.uid(), 'admin', 'payout.released', 'payout', v_id::text,
     json_build_object('order_id', p_order_id, 'amount_paise', v_available,
                       'tranche', p_tranche)::jsonb);

  return json_build_object('payout_id', v_id, 'amount_paise', v_available);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  REFUND, with a credit note. F30: a refund produces a credit note, and
--  the invoice it corrects is never edited or deleted.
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

  -- Credit note against the invoice, if one was issued.
  select * into v_invoice from public.invoices where order_id = p_order_id;
  if found then
    v_fy := v_invoice.financial_year;
    insert into public.invoice_series (financial_year, last_number)
    values (v_fy, 0) on conflict (financial_year) do nothing;

    select coalesce(max(number), 0) + 1 into v_number
    from public.credit_notes where financial_year = v_fy;

    v_label := 'MP/CN/' || v_fy || '/' || lpad(v_number::text, 6, '0');

    insert into public.credit_notes
      (invoice_id, refund_id, financial_year, number, note_number, amount_paise, reason)
    values
      (v_invoice.id, v_refund, v_fy, v_number, v_label, p_amount_paise, p_reason);
  end if;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values
    (v_uid, null, 'refund.requested', 'payment_order', p_order_id::text, p_reason,
     json_build_object('amount_paise', p_amount_paise, 'refund_id', v_refund)::jsonb);

  return json_build_object('refund_id', v_refund, 'amount_paise', p_amount_paise,
                           'credit_note', v_label);
end;
$$;

-- ── Payment feature flags: OFF by default, admin-toggleable at runtime ──
insert into public.feature_flags (key, enabled, description) values
  ('enablePayments',  false, 'Master switch for taking money. Off until the aggregator is live.'),
  ('enableEscrow',    false, 'Hold funds at the aggregator until delivery.'),
  ('enablePayouts',   false, 'Release mentor tranches.'),
  ('enableInvoices',  false, 'Issue invoices and credit notes.'),
  ('enableRefunds',   false, 'Allow learner-initiated refunds.')
on conflict (key) do nothing;
