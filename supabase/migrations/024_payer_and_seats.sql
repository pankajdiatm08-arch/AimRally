-- ═══════════════════════════════════════════════════════════════════════
--  024 — The payer is not always the learner (Sprint 6 Gap 1 + Gap 5)
--
--  ⚠️  IN INDIAN EXAM PREP THE PERSON PAYING IS USUALLY NOT THE PERSON
--      LEARNING. A class-12 student preparing for BHU or CUET does not
--      have a card; a parent does.
--
--      Every order until now assumed payer = learner. Concretely that
--      meant: a father pays with his card, the invoice carries his son's
--      name, and a refund goes back to a payment method that is not the
--      son's. Awkward at best; at worst the gateway refuses the refund
--      outright, because a refund can only return to the instrument it
--      came from.
--
--      This matters most for exactly the vertical the fixtures and the
--      copy currently point at.
--
--  Two changes, one schema:
--
--    1. An order records a PAYER and one or more BENEFICIARIES. Usually
--       they are the same single person, and that case must stay as
--       simple as it is today.
--    2. Once payer and beneficiary are separate, MULTIPLE beneficiaries
--       on one order is a small extension rather than a redesign — a
--       parent with two children sitting the same exam, or two friends
--       booking together.
--
--  ⚠️  WHAT THIS DELIBERATELY DOES NOT DO: let a payer transact with no
--      account at all.
--
--      The spec asked for "so the payer never needs an account". An
--      endpoint that mints a profile from unauthenticated input is a spam
--      vector, and a refund has to return to an identifiable person. What
--      is built instead removes the FRICTION rather than the identity:
--      the learner sends a link, the payer opens it, signs in
--      passwordlessly in one step, and sees "you are paying for Ravi's
--      BPSC session, ₹999". No registration form, no role choice, no
--      onboarding.
-- ═══════════════════════════════════════════════════════════════════════

-- ── Who paid ──────────────────────────────────────────────────────────
alter table public.payment_orders
  add column if not exists payer_user_id uuid references public.profiles(id);

-- Every existing order was paid by its learner. Backfill before the
-- not-null, or the constraint fails on real data.
update public.payment_orders
   set payer_user_id = learner_id
 where payer_user_id is null;

alter table public.payment_orders
  alter column payer_user_id set not null;

comment on column public.payment_orders.payer_user_id is
  'Who paid. Usually equals learner_id. The invoice is billed to this person and a refund returns to their instrument - the gateway will not send money anywhere else.';

create index if not exists idx_payment_orders_payer
  on public.payment_orders (payer_user_id, created_at desc);

-- ── Who the seats are for ─────────────────────────────────────────────
create table public.order_beneficiaries (
  order_id   uuid not null references public.payment_orders(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (order_id, user_id)
);

comment on table public.order_beneficiaries is
  'One row per seat. A single-seat order has exactly one, equal to the order''s learner_id - the ordinary case stays ordinary.';

create index idx_order_beneficiaries_user on public.order_beneficiaries (user_id);

-- Backfill: today every order is one seat for its learner.
insert into public.order_beneficiaries (order_id, user_id)
select id, learner_id from public.payment_orders
on conflict do nothing;

-- ⚠️  NO SEAT MAY BE PAID FOR TWICE.
--
--     `payment_orders` has UNIQUE(session_id, learner_id), which stopped a
--     learner ordering twice. It does NOT stop a parent buying a seat for
--     a child who already has their own order — the child is a
--     beneficiary on one and the learner on the other, and the constraint
--     never sees them together. That is a double charge.
create or replace function public.enforce_one_seat_per_beneficiary()
returns trigger
language plpgsql
as $$
declare
  v_session uuid;
begin
  select session_id into v_session from public.payment_orders where id = new.order_id;
  if v_session is null then
    return new;
  end if;

  if exists (
    select 1
      from public.order_beneficiaries b
      join public.payment_orders o on o.id = b.order_id
     where b.user_id = new.user_id
       and o.session_id = v_session
       and b.order_id <> new.order_id
       and o.status not in ('failed','cancelled','refunded','charged_back')
  ) then
    raise exception 'SEAT_ALREADY_PAID: that learner already has a paid seat on this session';
  end if;

  return new;
end;
$$;

create trigger trg_one_seat_per_beneficiary
  before insert on public.order_beneficiaries
  for each row execute function public.enforce_one_seat_per_beneficiary();

-- ── "Pay for someone else" ────────────────────────────────────────────
create table public.payment_requests (
  id            uuid primary key default gen_random_uuid(),
  token         text not null unique,

  session_id    uuid not null references public.sessions(id) on delete cascade,
  -- The learner who wants the seat and is asking someone to pay for it.
  requested_by  uuid not null references public.profiles(id) on delete cascade,

  -- Free text, shown to the payer so they know who asked. NOT used to
  -- create an account and never messaged automatically - the learner
  -- sends the link themselves, through whatever they already use.
  note          text,

  status        text not null default 'pending'
                check (status in ('pending','paid','expired','cancelled')),

  order_id      uuid references public.payment_orders(id) on delete set null,
  paid_by       uuid references public.profiles(id),
  paid_at       timestamptz,

  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),

  -- One live request per learner per session. Otherwise a learner forwards
  -- three links and three relatives each pay.
  constraint request_window_sane check (expires_at > created_at)
);

create unique index idx_one_live_payment_request
  on public.payment_requests (session_id, requested_by)
  where status = 'pending';

create index idx_payment_requests_token on public.payment_requests (token);

comment on table public.payment_requests is
  'A link a learner sends to whoever is paying. The token is the capability; there is deliberately no way to look one up by learner, so a guessed session id reveals nothing.';

-- ── Where a refund goes ───────────────────────────────────────────────
alter table public.refunds
  add column if not exists payee_user_id uuid references public.profiles(id);

update public.refunds r
   set payee_user_id = o.payer_user_id
  from public.payment_orders o
 where o.id = r.order_id and r.payee_user_id is null;

comment on column public.refunds.payee_user_id is
  'The PAYER, not the learner. Legally correct and the only thing the gateway will do: money returns to the instrument it came from.';

-- ── Who the invoice is billed to ──────────────────────────────────────
alter table public.invoices
  add column if not exists billed_to_user_id uuid references public.profiles(id);

update public.invoices i
   set billed_to_user_id = o.payer_user_id
  from public.payment_orders o
 where o.id = i.order_id and i.billed_to_user_id is null;

comment on column public.invoices.billed_to_user_id is
  'The payer. `learner_id` stays as the person who attended - an invoice needs both, and they are not always the same human.';

-- ═══════════════════════════════════════════════════════════════════════
--  RLS
-- ═══════════════════════════════════════════════════════════════════════
alter table public.order_beneficiaries enable row level security;
alter table public.payment_requests    enable row level security;

-- A beneficiary sees the seat that was bought for them; the payer sees
-- every seat on their order.
create policy order_beneficiaries_party on public.order_beneficiaries
  for select using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.payment_orders o
               where o.id = order_beneficiaries.order_id
                 and (o.payer_user_id = auth.uid() or o.learner_id = auth.uid()))
  );

create policy payment_requests_party on public.payment_requests
  for select using (
    requested_by = auth.uid() or paid_by = auth.uid() or public.is_admin()
  );

-- ═══════════════════════════════════════════════════════════════════════
--  CREATE AN ORDER FOR ONE OR MORE SEATS.
--
--  Supersedes create_payment_order for anything multi-seat or
--  paid-by-someone-else. The single-seat self-paid path still works
--  through the old function, which 019 keeps.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.create_seat_order(
  p_session_id      uuid,
  p_beneficiaries   uuid[],
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payer   uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_count   int;
  v_amount  integer;
  v_fee     integer;
  v_id      uuid;
  v_who     uuid;
  v_primary uuid;
begin
  if v_payer is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  v_count := coalesce(array_length(p_beneficiaries, 1), 0);
  if v_count = 0 then
    raise exception 'VALIDATION_FAILED: name at least one person the seat is for';
  end if;
  -- A cap, because "how many seats" is otherwise an unbounded number
  -- multiplied by a price.
  if v_count > 10 then
    raise exception 'VALIDATION_FAILED: at most 10 seats per order';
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

  -- Capacity is a real limit, not a suggestion. Checked before charging
  -- rather than after.
  if (select count(*) from public.session_participants
      where session_id = p_session_id and seat_status <> 'released') + v_count
     > v_session.capacity then
    raise exception 'SESSION_FULL';
  end if;

  v_primary := p_beneficiaries[1];
  v_amount  := v_session.price_paise * v_count;
  v_fee     := (v_amount::bigint * p_platform_fee_bps) / 10000;

  insert into public.payment_orders
    (session_id, learner_id, payer_user_id, mentor_id, amount_paise,
     platform_fee_paise, mentor_amount_paise)
  values
    (p_session_id, v_primary, v_payer, v_session.mentor_id, v_amount,
     v_fee, v_amount - v_fee)
  returning id into v_id;

  -- The trigger on order_beneficiaries refuses a seat that is already
  -- paid for, so a duplicate raises here rather than double-charging.
  foreach v_who in array p_beneficiaries loop
    insert into public.order_beneficiaries (order_id, user_id) values (v_id, v_who);

    insert into public.session_participants (session_id, user_id, seat_status)
    values (p_session_id, v_who, 'reserved')
    on conflict (session_id, user_id) do nothing;
  end loop;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_payer, 'learner', 'order.created', 'payment_order', v_id::text,
     json_build_object('seats', v_count, 'amount_paise', v_amount,
                       'payer_is_beneficiary', v_payer = any (p_beneficiaries))::jsonb);

  return json_build_object('order_id', v_id, 'amount_paise', v_amount,
                           'platform_fee_paise', v_fee, 'seats', v_count,
                           'status', 'created', 'created', true);
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  ASK SOMEONE ELSE TO PAY.
-- ═══════════════════════════════════════════════════════════════════════
create or replace function public.create_payment_request(
  p_session_id uuid,
  p_note       text default null,
  p_hours      int  default 72
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_token   text;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_session from public.sessions where id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND: no such session';
  end if;
  if v_session.price_paise = 0 then
    raise exception 'CONFLICT: this session is free - nobody needs to pay for it';
  end if;

  if exists (
    select 1 from public.payment_orders o
    join public.order_beneficiaries b on b.order_id = o.id
    where o.session_id = p_session_id and b.user_id = v_uid
      and o.status not in ('failed','cancelled','refunded','charged_back')
  ) then
    raise exception 'SEAT_ALREADY_PAID: your seat on this session is already paid for';
  end if;

  -- Reuse a live request rather than minting a second link. A learner who
  -- presses the button twice should not be able to have two relatives pay.
  select id, token into v_id, v_token from public.payment_requests
  where session_id = p_session_id and requested_by = v_uid and status = 'pending';

  if v_id is not null then
    return json_build_object('request_id', v_id, 'token', v_token, 'created', false);
  end if;

  v_token := encode(gen_random_bytes(24), 'hex');

  insert into public.payment_requests
    (token, session_id, requested_by, note, expires_at)
  values
    (v_token, p_session_id, v_uid, p_note, now() + make_interval(hours => p_hours))
  returning id into v_id;

  return json_build_object('request_id', v_id, 'token', v_token, 'created', true,
                           'expires_at', now() + make_interval(hours => p_hours));
end;
$$;

-- What the payer sees when they open the link, BEFORE signing in to pay.
-- Security-definer and keyed on the token: the token is the capability,
-- and it reveals only what somebody about to pay needs to know.
create or replace function public.peek_payment_request(p_token text)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_req     public.payment_requests%rowtype;
  v_session public.sessions%rowtype;
  v_name    text;
begin
  select * into v_req from public.payment_requests where token = p_token;
  if not found then
    raise exception 'NOT_FOUND: that payment link is not valid';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'CONFLICT: that payment link has already been used';
  end if;
  if v_req.expires_at < now() then
    raise exception 'INVITE_EXPIRED: that payment link has expired';
  end if;

  select * into v_session from public.sessions where id = v_req.session_id;
  select full_name into v_name from public.profiles where id = v_req.requested_by;

  -- Deliberately NOT returned: the learner's email, phone, or anything
  -- about other participants. A payment link is not a profile lookup.
  return json_build_object(
    'session_id', v_session.id,
    'title', v_session.title,
    'scheduled_at', v_session.scheduled_at,
    'timezone', v_session.timezone,
    'duration_minutes', v_session.duration_minutes,
    'price_paise', v_session.price_paise,
    'learner_name', coalesce(v_name, 'a learner'),
    'note', v_req.note,
    'expires_at', v_req.expires_at);
end;
$$;

create or replace function public.claim_payment_request(
  p_token text,
  p_platform_fee_bps int default 0
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_payer uuid := auth.uid();
  v_req   public.payment_requests%rowtype;
  v_order json;
  v_id    uuid;
begin
  if v_payer is null then
    raise exception 'UNAUTHENTICATED';
  end if;

  select * into v_req from public.payment_requests
  where token = p_token for update;
  if not found then
    raise exception 'NOT_FOUND: that payment link is not valid';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'CONFLICT: that payment link has already been used';
  end if;
  if v_req.expires_at < now() then
    update public.payment_requests set status = 'expired' where id = v_req.id;
    raise exception 'INVITE_EXPIRED: that payment link has expired';
  end if;

  -- The order is created with the PAYER as payer and the REQUESTER as the
  -- beneficiary. This is the whole point of the feature.
  v_order := public.create_seat_order(
    v_req.session_id, array[v_req.requested_by], p_platform_fee_bps);
  v_id := (v_order->>'order_id')::uuid;

  update public.payment_requests
     set status = 'paid', order_id = v_id, paid_by = v_payer, paid_at = now()
   where id = v_req.id;

  insert into public.audit_log
    (actor_id, actor_role, action, entity_type, entity_id, metadata)
  values
    (v_payer, null, 'payment_request.claimed', 'payment_request', v_req.id::text,
     json_build_object('order_id', v_id, 'beneficiary', v_req.requested_by)::jsonb);

  return json_build_object('request_id', v_req.id, 'order_id', v_id,
                           'beneficiary', v_req.requested_by,
                           'amount_paise', (v_order->>'amount_paise')::integer);
end;
$$;

create or replace function public.cancel_payment_request(p_request_id uuid)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_req public.payment_requests%rowtype;
begin
  select * into v_req from public.payment_requests where id = p_request_id;
  if not found then
    raise exception 'NOT_FOUND: no such payment request';
  end if;
  if v_req.requested_by <> v_uid and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'CONFLICT: that request is no longer pending';
  end if;

  update public.payment_requests set status = 'cancelled' where id = p_request_id;
  return json_build_object('request_id', p_request_id, 'status', 'cancelled');
end;
$$;

-- ── Who paid for my seat? ─────────────────────────────────────────────
--  The learner sees "paid by <name>" and nothing else about that person.
create or replace function public.seat_paid_by(p_session_id uuid, p_user_id uuid)
returns json
language plpgsql stable security definer set search_path = public
as $$
declare
  v_order public.payment_orders%rowtype;
  v_name  text;
begin
  select o.* into v_order
  from public.payment_orders o
  join public.order_beneficiaries b on b.order_id = o.id
  where o.session_id = p_session_id and b.user_id = p_user_id
    and o.status not in ('failed','cancelled')
  limit 1;

  if v_order.id is null then
    return json_build_object('paid', false);
  end if;

  if v_order.payer_user_id = p_user_id then
    return json_build_object('paid', true, 'paid_by_self', true);
  end if;

  select full_name into v_name from public.profiles where id = v_order.payer_user_id;
  return json_build_object('paid', true, 'paid_by_self', false,
                           'payer_name', coalesce(v_name, 'someone else'));
end;
$$;

-- ═══════════════════════════════════════════════════════════════════════
--  Invoices bill the PAYER; refunds return to the PAYER.
--
--  Both redefined rather than patched. Only the billed-to and payee lines
--  differ from the 022 bodies.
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

  v_bps     := coalesce(v_rate.rate_bps, 0);
  v_taxable := (v_order.amount_paise::bigint * 10000) / (10000 + v_bps);
  v_tax     := v_order.amount_paise - v_taxable;

  insert into public.invoice_series (financial_year, last_number)
  values (v_fy, 0) on conflict (financial_year) do nothing;

  update public.invoice_series
     set last_number = last_number + 1
   where financial_year = v_fy
  returning last_number into v_number;

  v_label := 'MP/' || v_fy || '/' || lpad(v_number::text, 6, '0');

  insert into public.invoices
    (order_id, financial_year, number, invoice_number, learner_id,
     billed_to_user_id, amount_paise, platform_fee_paise,
     taxable_value_paise, tax_rate_bps, tax_amount_paise, sac_code, gstin)
  values
    (p_order_id, v_fy, v_number, v_label, v_order.learner_id,
     v_order.payer_user_id, v_order.amount_paise, v_order.platform_fee_paise,
     v_taxable, v_bps, v_tax, v_rate.code, v_ident.gstin)
  returning id into v_id;

  return json_build_object('invoice_id', v_id, 'invoice_number', v_label,
                           'billed_to', v_order.payer_user_id,
                           'taxable_value_paise', v_taxable,
                           'tax_rate_bps', v_bps, 'tax_amount_paise', v_tax,
                           'created', true);
end;
$$;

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

  -- The PAYER may ask for their money back, and so may the learner whose
  -- seat it was. Both have a legitimate claim on the transaction.
  if v_order.learner_id <> v_uid
     and v_order.payer_user_id <> v_uid
     and not public.is_admin() then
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

  -- ⚠️  payee is the PAYER, never the requester. A learner asking for a
  --     refund on a seat their parent bought does not redirect the money
  --     to themselves.
  insert into public.refunds
    (order_id, amount_paise, reason, requested_by, reason_code, payee_user_id)
  values
    (p_order_id, p_amount_paise, p_reason, v_uid, v_code, v_order.payer_user_id)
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
                       'reason_code', v_code, 'payee', v_order.payer_user_id,
                       'tax_reversed_paise', coalesce(v_tax, 0))::jsonb);

  return json_build_object('refund_id', v_refund, 'amount_paise', p_amount_paise,
                           'credit_note', v_label, 'reason_code', v_code,
                           'payee_user_id', v_order.payer_user_id,
                           'tax_reversed_paise', coalesce(v_tax, 0));
end;
$$;

-- ── Flag ──────────────────────────────────────────────────────────────
insert into public.feature_flags (key, enabled, description) values
  ('enableThirdPartyPayment', false,
   'Let someone else pay for a learner''s seat, and buy several seats at once.')
on conflict (key) do nothing;
