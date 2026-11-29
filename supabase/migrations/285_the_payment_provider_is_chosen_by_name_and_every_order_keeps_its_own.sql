-- ═══════════════════════════════════════════════════════════════════════
--  285 — THE PAYMENT PROVIDER IS CHOSEN BY NAME, AND EVERY ORDER KEEPS ITS OWN
-- ═══════════════════════════════════════════════════════════════════════
--  Owner decision, 16 Oct 2026: if Razorpay ever rejects or suspends the
--  account, an admin must be able to switch to another provider BY NAME in
--  the console, in production, without a deploy. Code support for Razorpay
--  and Cashfree now; PayU, Instamojo and Easebuzz slot in later.
--
--  EVERYTHING HERE DEFAULTS TO TODAY'S BEHAVIOUR. The setting ships NULL
--  ("follow PAYMENTS_GATEWAY"), every new function parameter defaults to
--  NULL, and a NULL takes exactly the pre-285 path.
--
--  1. payment_gateways — the database half of the provider registry
--     (src/lib/payments/registry.ts): the id formats a captured payment and
--     a refund must match, per provider. A provider with NULL patterns can
--     have nothing recorded against it and cannot be selected. Razorpay's
--     are the literal regexes 069/138/185/188/267 hard-coded; Cashfree's
--     payment id is its numeric `cf_payment_id`, and the refund id we record
--     is OUR refund uuid, which Cashfree takes as `refund_id`.
--
--  2. payment_gateway_settings — one row; `active_gateway` is the provider
--     NEW checkouts open on, or NULL to follow PAYMENTS_GATEWAY. A NAME
--     ONLY: API keys stay in environment variables, never here (rule 9).
--     Changed only by admin_set_active_payment_gateway: platform scope, a
--     reason, a provider with id patterns, a PASSING check in the last 7
--     days, and an audit row (rule 6).
--
--  3. payment_gateway_checks — append-only record of zero-money self-checks
--     the SERVER ran. Written only by record_payment_gateway_check, which is
--     service-role only: a browser cannot claim a check passed.
--
--  4. STICKY PER ORDER. attach_gateway_order now records which provider
--     bound the order (payment_orders.gateway existed since 019 and nothing
--     ever wrote it — §2.3 of docs/PAYMENTS_GATEWAY_SWITCH.md). Its webhook,
--     refunds and reconciliation then go through THAT provider whatever the
--     setting says later. run_reconciliation already filters on the column,
--     so a per-provider run now compares against that provider's orders.
--
--  5. record_payment_event takes the gateway and the payment/refund ids as
--     explicit parameters for a provider whose payload is not Razorpay's
--     shape — the payload column stays the audit record of what the gateway
--     actually sent. With p_gateway NULL the body is 267's, path for path.
--     record_refund_gateway_result and queue_second_capture_refund check
--     ids against the ORDER's provider instead of `^rfnd_` / `^pay_`.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1. the providers, and what their ids look like ──────────────────────
create table public.payment_gateways (
  key                text primary key check (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  label              text not null,
  payment_id_pattern text,
  refund_id_pattern  text,
  created_at         timestamptz not null default now()
);

comment on table public.payment_gateways is
  '285. The database half of src/lib/payments/registry.ts. payment_id_pattern / refund_id_pattern are the shapes a captured payment id and a recorded refund id must match for that provider; NULL means nothing can be recorded against it (unimplemented) and it cannot be selected. Changed only by migrations.';

insert into public.payment_gateways (key, label, payment_id_pattern, refund_id_pattern) values
  ('razorpay',  'Razorpay',          '^pay_[A-Za-z0-9]+$', '^rfnd_[A-Za-z0-9]+$'),
  ('cashfree',  'Cashfree Payments', '^[0-9]{1,32}$',
                '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  ('payu',      'PayU',              null, null),
  ('instamojo', 'Instamojo',         null, null),
  ('easebuzz',  'Easebuzz',          null, null)
on conflict (key) do nothing;

alter table public.payment_gateways enable row level security;
create policy payment_gateways_admin_read
  on public.payment_gateways for select using (public.is_admin());
grant select on table public.payment_gateways to authenticated, service_role;
revoke insert, update, delete, truncate on table public.payment_gateways from anon, authenticated;
revoke select on table public.payment_gateways from anon;

/**
 * Does `p_id` have the shape `p_gateway` issues for a payment / refund?
 * NULL gateway is Razorpay: the meaning every pre-285 row and call has.
 */
create or replace function public.payment_gateway_id_ok(p_gateway text, p_kind text, p_id text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_id is not null and exists (
    select 1 from public.payment_gateways g
     where g.key = coalesce(p_gateway, 'razorpay')
       and case p_kind when 'payment' then g.payment_id_pattern
                       when 'refund'  then g.refund_id_pattern end is not null
       and p_id ~ case p_kind when 'payment' then g.payment_id_pattern
                              when 'refund'  then g.refund_id_pattern end
  );
$$;

comment on function public.payment_gateway_id_ok(text, text, text) is
  '285. True when p_id matches the payment or refund id pattern payment_gateways holds for p_gateway (NULL = razorpay). False for an unknown provider or one with no pattern. Private: called by the money functions.';

revoke all on function public.payment_gateway_id_ok(text, text, text) from public, anon, authenticated;
grant execute on function public.payment_gateway_id_ok(text, text, text) to service_role;

-- ── 2. the active provider ──────────────────────────────────────────────
create table public.payment_gateway_settings (
  id             boolean primary key default true check (id),
  active_gateway text references public.payment_gateways(key),
  updated_by     uuid references public.profiles(id),
  updated_at     timestamptz not null default now()
);

insert into public.payment_gateway_settings (id, active_gateway) values (true, null)
on conflict (id) do nothing;

comment on table public.payment_gateway_settings is
  '285. One row. active_gateway is the provider NEW checkouts open on; NULL follows PAYMENTS_GATEWAY (unset = razorpay), which is the shipped state. A name only - provider keys live in environment variables. Read by signed-in users (checkout needs it); written only through admin_set_active_payment_gateway.';

alter table public.payment_gateway_settings enable row level security;
create policy payment_gateway_settings_read
  on public.payment_gateway_settings for select using (true);
grant select on table public.payment_gateway_settings to authenticated, service_role;
revoke select on table public.payment_gateway_settings from anon;
revoke insert, update, delete, truncate on table public.payment_gateway_settings from anon, authenticated;

-- ── 3. the checks ───────────────────────────────────────────────────────
create table public.payment_gateway_checks (
  id         uuid primary key default gen_random_uuid(),
  -- Order of recording. checked_at alone ties inside one transaction, and
  -- "the newest check" must never be a coin toss between a pass and a fail.
  seq        bigint generated always as identity,
  gateway    text not null references public.payment_gateways(key),
  mode       text check (mode in ('test', 'live')),
  passed     boolean not null,
  detail     text not null check (length(detail) between 1 and 500),
  checked_by uuid not null references public.profiles(id),
  checked_at timestamptz not null default clock_timestamp()
);

create index payment_gateway_checks_latest on public.payment_gateway_checks (gateway, seq desc);

comment on table public.payment_gateway_checks is
  '285. Append-only. One row per zero-money provider self-check the server ran (keys authenticate; webhook signatures verify and a tampered body is refused). Written only by record_payment_gateway_check (service role). No key material.';

alter table public.payment_gateway_checks enable row level security;
create policy payment_gateway_checks_admin_read
  on public.payment_gateway_checks for select using (public.is_admin());
grant select on table public.payment_gateway_checks to authenticated, service_role;
revoke select on table public.payment_gateway_checks from anon;
revoke insert, update, delete, truncate on table public.payment_gateway_checks from anon, authenticated;

/**
 * SERVICE ROLE ONLY. The server ran the check; this records what happened.
 * The actor must be an active admin with the platform scope — checked here
 * by id because a service-role call has no auth.uid().
 */
create or replace function public.record_payment_gateway_check(
  p_actor   uuid,
  p_gateway text,
  p_mode    text,
  p_passed  boolean,
  p_detail  text
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_detail text := nullif(btrim(coalesce(p_detail, '')), '');
  v_id     uuid;
begin
  if auth.uid() is not null then
    raise exception 'FORBIDDEN: a provider check is recorded by the server that ran it';
  end if;
  if p_actor is null or not public.has_scope(p_actor, 'platform') then
    raise exception 'SCOPE_REQUIRED: this action needs the platform scope';
  end if;
  if not exists (select 1 from public.payment_gateways g where g.key = p_gateway) then
    raise exception 'VALIDATION_FAILED: unknown payment provider';
  end if;
  if p_mode is not null and p_mode not in ('test', 'live') then
    raise exception 'VALIDATION_FAILED: a check runs in test or live mode';
  end if;
  if p_passed is null or v_detail is null then
    raise exception 'VALIDATION_FAILED: a check needs a result and a sentence saying what it found';
  end if;

  insert into public.payment_gateway_checks (gateway, mode, passed, detail, checked_by)
  values (p_gateway, p_mode, p_passed, left(v_detail, 500), p_actor)
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (p_actor, 'admin', 'payment_gateway.checked', 'payment_gateway', p_gateway, null,
          jsonb_build_object('check_id', v_id, 'mode', p_mode, 'passed', p_passed));

  return json_build_object('id', v_id, 'passed', p_passed);
end;
$$;

comment on function public.record_payment_gateway_check(uuid, text, text, boolean, text) is
  '285. Service role only. Records a zero-money provider self-check the server ran for a platform-scope admin, and audits it. Returns {id, passed}.';

revoke all on function public.record_payment_gateway_check(uuid, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.record_payment_gateway_check(uuid, text, text, boolean, text) to service_role;

/**
 * The switch. NULL (or blank) follows PAYMENTS_GATEWAY again. A provider
 * may be named only when it has id patterns (it is implemented in SQL) and
 * its newest check passed in the last 7 days. Keys and the adapter's own
 * `implemented` claim are environment facts Postgres cannot see; the API
 * refuses on those before it gets here.
 */
create or replace function public.admin_set_active_payment_gateway(
  p_gateway text,
  p_reason  text
)
returns json
language plpgsql volatile security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
  v_reason  text := nullif(btrim(coalesce(p_reason, '')), '');
  v_before  text;
  v_check   public.payment_gateway_checks%rowtype;
begin
  -- FORBIDDEN / SCOPE_REQUIRED first, so a stranger learns nothing from validation.
  perform public.require_scope('platform');

  if v_reason is null or length(v_reason) < 3 then
    raise exception 'REASON_REQUIRED: say why new payments should go to a different provider';
  end if;
  if length(v_reason) > 500 then
    raise exception 'VALIDATION_FAILED: a reason is at most 500 characters';
  end if;

  if v_gateway is not null then
    if not exists (select 1 from public.payment_gateways g where g.key = v_gateway) then
      raise exception 'VALIDATION_FAILED: unknown payment provider';
    end if;
    if not exists (select 1 from public.payment_gateways g
                    where g.key = v_gateway
                      and g.payment_id_pattern is not null and g.refund_id_pattern is not null) then
      raise exception 'GATEWAY_NOT_IMPLEMENTED: % cannot take payments yet', v_gateway;
    end if;
    select * into v_check from public.payment_gateway_checks c
     where c.gateway = v_gateway
     order by c.seq desc
     limit 1;
    if v_check.id is null or not v_check.passed or v_check.checked_at < now() - interval '7 days' then
      raise exception 'GATEWAY_NOT_VERIFIED: run the % check and see it pass (within 7 days) before switching to it', v_gateway;
    end if;
  end if;

  select s.active_gateway into v_before from public.payment_gateway_settings s where s.id for update;
  if not found then
    insert into public.payment_gateway_settings (id, active_gateway) values (true, null);
    v_before := null;
  end if;

  update public.payment_gateway_settings s
     set active_gateway = v_gateway, updated_by = v_uid, updated_at = now()
   where s.id;

  insert into public.audit_log (actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (v_uid, 'admin', 'payment_gateway.active_set', 'payment_gateway_settings', 'active_gateway',
          v_reason, jsonb_build_object('before', v_before, 'after', v_gateway,
                                       'check_id', v_check.id));

  return json_build_object('activeGateway', v_gateway);
end;
$$;

comment on function public.admin_set_active_payment_gateway(text, text) is
  '285. Platform scope. Names the provider new checkouts open on (NULL follows PAYMENTS_GATEWAY), with a reason; refuses a provider with no id patterns or without a passing check in the last 7 days; audits before/after. Returns {activeGateway}.';

revoke all on function public.admin_set_active_payment_gateway(text, text) from public, anon;
grant execute on function public.admin_set_active_payment_gateway(text, text) to authenticated, service_role;

-- ── 4. an order records the provider that bound it ──────────────────────
-- A third parameter with a default would sit beside the two-argument
-- function as an overload PostgREST cannot choose between, so the old
-- signature goes and the new one carries its grants.
drop function if exists public.attach_gateway_order(uuid, text);

create or replace function public.attach_gateway_order(
  p_order_id uuid,
  p_gateway_order_id text,
  p_gateway text default null
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_order   public.payment_orders%rowtype;
  v_owner   uuid;
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
begin
  if coalesce(trim(p_gateway_order_id), '') = '' then
    raise exception 'VALIDATION_FAILED: a gateway order id is required';
  end if;
  -- 285: a provider is named only if it is one we know.
  if v_gateway is not null
     and not exists (select 1 from public.payment_gateways g where g.key = v_gateway) then
    raise exception 'VALIDATION_FAILED: unknown payment provider';
  end if;

  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  if v_uid is not null
     and v_order.learner_id <> v_uid
     and coalesce(v_order.payer_user_id, v_order.learner_id) <> v_uid
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if v_order.gateway_order_id is not null then
    if v_order.gateway_order_id = trim(p_gateway_order_id) then
      -- 285: the same binding is a retry — unless it now claims another
      -- provider, which would re-route this order's webhooks and refunds.
      if v_gateway is not null and v_order.gateway is distinct from v_gateway then
        raise exception 'CONFLICT: this order is bound at a different payment provider';
      end if;
      return json_build_object('order_id', v_order.id,
                               'gateway_order_id', v_order.gateway_order_id,
                               'bound', false);
    end if;
    -- 233: the one replacement allowed — an unpaid mock binding.
    if not (v_order.gateway_order_id like 'mock\_order\_%' escape '\'
            and trim(p_gateway_order_id) not like 'mock\_%' escape '\'
            and v_order.status in ('created', 'attempted', 'failed')) then
      raise exception 'CONFLICT: this order is already bound to a different gateway order';
    end if;
  end if;

  if v_order.status not in ('created', 'attempted', 'failed') then
    raise exception 'CONFLICT: only an unpaid order can be bound to a gateway order';
  end if;

  begin
    update public.payment_orders
       set gateway_order_id = trim(p_gateway_order_id),
           -- 285: NULL (the mock aggregator, and every pre-285 caller)
           -- leaves the column exactly as it was.
           gateway = coalesce(v_gateway, gateway),
           status = case when status = 'created' then 'attempted' else status end
     where id = p_order_id;
  exception
    when unique_violation then
      select learner_id into v_owner from public.payment_orders
       where gateway_order_id = trim(p_gateway_order_id);
      raise exception
        'CONFLICT: gateway order % is already bound to another order (learner %)',
        trim(p_gateway_order_id), v_owner;
  end;

  return json_build_object('order_id', v_order.id,
                           'gateway_order_id', trim(p_gateway_order_id),
                           'bound', true);
end;
$$;

comment on function public.attach_gateway_order(uuid, text, text) is
  '233 + 285. Binds an unpaid order to its gateway order (an unpaid mock binding may be replaced by a live one; nothing else). p_gateway records which provider bound it, so its webhook, refunds and reconciliation stay with that provider; NULL leaves payment_orders.gateway unchanged.';

revoke all on function public.attach_gateway_order(uuid, text, text) from public, anon;
grant execute on function public.attach_gateway_order(uuid, text, text) to authenticated, service_role;

-- ── 5. the money door, per provider ─────────────────────────────────────
drop function if exists public.record_payment_event(text, text, text, integer, boolean, jsonb);

create or replace function public.record_payment_event(
  p_external_event_id   text,
  p_gateway_order_id    text,
  p_event_type          text,
  p_amount_paise        integer,
  p_signature_valid     boolean,
  p_payload             jsonb,
  p_gateway             text default null,
  p_gateway_payment_id  text default null,
  p_gateway_refund_id   text default null
)
returns json language plpgsql security definer set search_path=public as $$
declare
  v_order public.payment_orders%rowtype;
  v_event_id bigint;
  v_payment_id text;
  v_refund_id text;
  v_remaining integer;
  v_refund public.refunds%rowtype;
  v_refund_known boolean := false;
  v_moved boolean := false;
  v_seated int := 0;
  v_user uuid;
  v_verdict text;
  v_lost uuid[] := '{}'::uuid[];
  v_over_capacity boolean := false;
  v_second_refund uuid;
  -- 285: NULL is the pre-285 caller (Razorpay or the mock) and takes 267's path.
  v_gateway text := nullif(lower(btrim(coalesce(p_gateway, ''))), '');
begin
  if v_gateway is not null
     and not exists (select 1 from public.payment_gateways g where g.key = v_gateway) then
    raise exception 'VALIDATION_FAILED: unknown payment provider';
  end if;

  if not coalesce(p_signature_valid,false) then
    insert into public.payment_events
      (external_event_id,gateway,event_type,amount_paise,signature_valid,payload,error)
    values
      ('rejected:'||coalesce(nullif(p_external_event_id,''),'unknown')||':'||
       extract(epoch from clock_timestamp())::text,
       coalesce(v_gateway,'razorpay'),p_event_type,p_amount_paise,false,coalesce(p_payload,'{}'::jsonb),'signature invalid');
    raise exception 'FORBIDDEN: webhook signature is not valid';
  end if;

  if nullif(trim(coalesce(p_external_event_id,'')),'') is null then
    raise exception 'VALIDATION_FAILED: signed gateway event has no stable id';
  end if;

  if v_gateway is null or v_gateway = 'razorpay' then
    -- Razorpay's own payload paths, exactly as 267 read them.
    v_payment_id := coalesce(
      p_payload #>> '{payload,payment,entity,id}',
      p_payload #>> '{payload,refund,entity,payment_id}'
    );
    v_refund_id := p_payload #>> '{payload,refund,entity,id}';
  else
    -- 285: another provider's ids arrive as parameters, never by rebuilding
    -- a Razorpay-shaped payload. The payload stays what the gateway sent.
    v_payment_id := nullif(btrim(coalesce(p_gateway_payment_id,'')),'');
    v_refund_id := nullif(btrim(coalesce(p_gateway_refund_id,'')),'');
  end if;

  -- 285: a named provider only ever finds ITS OWN orders. An event signed by
  -- one provider can never move an order another provider holds.
  if p_gateway_order_id is not null then
    select * into v_order from public.payment_orders
     where gateway_order_id=p_gateway_order_id
       and (v_gateway is null or gateway = v_gateway)
       for update;
  end if;
  if v_order.id is null and v_payment_id is not null then
    select * into v_order from public.payment_orders
     where gateway_payment_id=v_payment_id
       and (v_gateway is null or gateway = v_gateway)
       for update;
  end if;
  -- 267 (7): a refund of a SECOND capture names a payment that is not the
  -- order's own; its refund intent knows which order it belongs to.
  if v_order.id is null and v_payment_id is not null then
    select o.* into v_order
      from public.refunds f
      join public.payment_orders o on o.id = f.order_id
     where f.gateway_payment_id = v_payment_id
       and (v_gateway is null or o.gateway = v_gateway)
     order by f.created_at
     limit 1
       for update of o;
  end if;

  insert into public.payment_events
    (external_event_id,order_id,gateway,event_type,amount_paise,signature_valid,payload)
  values(p_external_event_id,v_order.id,coalesce(v_gateway,'razorpay'),p_event_type,p_amount_paise,true,coalesce(p_payload,'{}'::jsonb))
  on conflict(external_event_id) do nothing returning id into v_event_id;

  if v_event_id is null then
    return json_build_object('duplicate',true,'moved_money',false);
  end if;
  if v_order.id is null then
    update public.payment_events set processed_at=now(),error='no matching order' where id=v_event_id;
    return json_build_object('duplicate',false,'moved_money',false,'error','no matching order');
  end if;

  if p_event_type in ('payment.captured','order.paid','payment.failed')
     and p_amount_paise is not null and p_amount_paise <> v_order.amount_paise then
    update public.payment_events set processed_at=now(),error='amount mismatch' where id=v_event_id;
    raise exception 'CONFLICT: gateway amount % does not match order amount %',p_amount_paise,v_order.amount_paise;
  end if;

  if p_event_type in ('payment.captured','order.paid') then
    -- 285: the id must have the shape THIS provider issues (NULL = razorpay,
    -- i.e. 267's `^pay_[A-Za-z0-9]+$`, unchanged).
    if v_payment_id is null or not public.payment_gateway_id_ok(v_gateway, 'payment', v_payment_id) then
      update public.payment_events set processed_at=now(),error='missing payment id' where id=v_event_id;
      raise exception 'CONFLICT: signed payment event has no payment id';
    end if;

    -- 267 (7). This order has already been captured: the same payment
    -- again is a duplicate; a different one is a second charge, refunded.
    if v_order.gateway_payment_id is not null then
      if v_order.gateway_payment_id = v_payment_id
         or exists (select 1 from public.refunds f
                     where f.order_id = v_order.id
                       and f.intent_key = 'second_capture:' || v_payment_id) then
        update public.payment_events
           set processed_at=now(),
               error=case when v_order.gateway_payment_id = v_payment_id
                          then 'economic duplicate capture'
                          else 'economic duplicate second capture' end
         where id=v_event_id;
        return json_build_object('duplicate',true,'moved_money',false,'order_id',v_order.id);
      end if;

      v_second_refund := public.queue_second_capture_refund(
        v_order.id, v_payment_id, coalesce(p_amount_paise, v_order.amount_paise), p_external_event_id);

      update public.payment_events
         set processed_at=now(), error='second capture on a paid order; refund queued'
       where id=v_event_id;

      insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
      values(null,'system','payment.second_capture','payment_order',v_order.id::text,
        jsonb_build_object('external_event_id',p_external_event_id,
                           'amount_paise',coalesce(p_amount_paise, v_order.amount_paise),
                           'gateway_payment_id',v_payment_id,
                           'order_gateway_payment_id',v_order.gateway_payment_id,
                           'refund_id',v_second_refund));

      return json_build_object('duplicate',false,'moved_money',true,'order_id',v_order.id,
                               'second_capture',true,'refund_id',v_second_refund,'seated',false);
    end if;

    -- 267: `failed` too — a declined attempt then a successful retry.
    update public.payment_orders
       set status='paid_held',paid_at=coalesce(paid_at,now()),
           gateway_payment_id=coalesce(gateway_payment_id,v_payment_id)
     where id=v_order.id and status in ('created','attempted','failed','paid_held');

    -- GUARD 1 (188, 267): a lapsed hold is not a seat.
    for v_user in
      select b.user_id from public.order_beneficiaries b
       where b.order_id = v_order.id
       order by b.user_id
    loop
      v_verdict := public.confirm_paid_seat(v_order.session_id, v_user);
      if v_verdict = 'confirmed' then
        v_seated := v_seated + 1;
      elsif v_verdict = 'gone' then
        v_lost := array_append(v_lost, v_user);
      end if;
    end loop;

    -- 185: kept for any historic order with no beneficiary rows. Same guard.
    if v_seated = 0 then
      v_verdict := public.confirm_paid_seat(v_order.session_id, v_order.learner_id);
      if v_verdict = 'confirmed' then
        v_seated := 1;
      elsif v_verdict = 'gone' and not (v_order.learner_id = any (v_lost)) then
        v_lost := array_append(v_lost, v_order.learner_id);
      end if;
    end if;

    -- 188/267: the hold lapsed on a class that can absorb one more.
    if v_seated = 0 and public.session_absorbs_overage(v_order.session_id) then
      begin
        with reseated as (
          update public.session_participants
             set seat_status='confirmed', reserved_until=null
           where session_id=v_order.session_id
             and user_id=v_order.learner_id
          returning 1
        )
        select count(*) into v_seated from reseated;
      exception when others then
        if sqlerrm not like 'SESSION_FULL%' then
          raise;
        end if;
        v_seated := 0;
      end;

      if v_seated > 0 then
        v_over_capacity := true;
        insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
        values(null,'system','seat.reseated_over_capacity','payment_order',v_order.id::text,
          jsonb_build_object('learner_id',v_order.learner_id,'session_id',v_order.session_id,
                             'external_event_id',p_external_event_id));
      end if;
    end if;

    if cardinality(v_lost) > 0 then
      insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
      values(null,'system','seat.hold_lapsed_at_capture','payment_order',v_order.id::text,
        jsonb_build_object('session_id',v_order.session_id,'not_seated',to_jsonb(v_lost),
                           'seated',v_seated,'reseated_over_capacity',v_over_capacity,
                           'external_event_id',p_external_event_id));
    end if;

    -- GUARD 2 (188): captured, and nobody got a seat.
    if v_seated = 0 then
      update public.payment_orders
         set unseated_at = now(),
             unseated_reason = 'the hold on this seat lapsed before the payment arrived'
       where id = v_order.id and unseated_at is null;

      insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
      values(null,'system','payment.captured_without_seat','payment_order',v_order.id::text,
        jsonb_build_object('learner_id',v_order.learner_id,'amount_paise',v_order.amount_paise,
                           'external_event_id',p_external_event_id,
                           'gateway_payment_id',v_payment_id));
    end if;

    update public.payment_requests
       set status='paid',
           paid_by=coalesce(claimed_by,v_order.payer_user_id),
           paid_at=now()
     where order_id=v_order.id and status<>'paid';

    v_moved := true;

  elsif p_event_type='payment.failed' then
    update public.payment_orders set status='failed'
     where id=v_order.id and status in ('created','attempted');

    -- 185: a declined card returns the link rather than burning it.
    update public.payment_requests
       set status='pending', order_id=null, claimed_by=null, claimed_at=null
     where order_id=v_order.id and status='claimed';

    -- 188: a failed payment hands the seat straight back.
    update public.session_participants
       set seat_status='released', reserved_until=null
     where session_id=v_order.session_id
       and user_id=v_order.learner_id
       and seat_status='reserved';

    v_moved := found;

  elsif p_event_type='refund.processed' then
    if v_refund_id is not null then
      select * into v_refund
        from public.refunds
       where gateway_refund_id=v_refund_id
       for update;
      v_refund_known := found;
      if v_refund_known then
        if p_amount_paise is null or p_amount_paise <> v_refund.amount_paise then
          update public.payment_events set processed_at=now(),error='refund intent amount mismatch' where id=v_event_id;
          raise exception 'CONFLICT: gateway refund amount does not match the local refund intent';
        end if;
        if v_refund.status='processed' then
          update public.payment_events set processed_at=now(),error='economic duplicate refund' where id=v_event_id;
          return json_build_object('duplicate',true,'moved_money',false,'order_id',v_order.id);
        end if;
      end if;
    end if;

    if v_refund_known and v_refund.gateway_payment_id is not null then
      -- 267 (7): the refund of a SECOND capture; the order's books are untouched.
      update public.refunds set status='processed',processed_at=coalesce(processed_at,now())
       where id=v_refund.id;
      v_moved := true;
    else
      v_remaining := greatest(0,v_order.amount_paise-v_order.refunded_paise);
      if p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise > v_remaining then
        update public.payment_events set processed_at=now(),error='invalid refund amount' where id=v_event_id;
        raise exception 'CONFLICT: refund amount exceeds remaining captured amount';
      end if;
      update public.payment_orders
         set refunded_paise=refunded_paise+p_amount_paise,
             status=case when refunded_paise+p_amount_paise>=amount_paise then 'refunded' else 'partially_refunded' end
       where id=v_order.id;
      if v_refund_known then
        update public.refunds set status='processed',processed_at=coalesce(processed_at,now())
         where id=v_refund.id;
      end if;
      v_moved := true;
    end if;

  elsif p_event_type='refund.failed' then
    if v_refund_id is not null then
      update public.refunds set status='failed'
       where gateway_refund_id=v_refund_id and status in ('requested','pending');
    end if;

  elsif p_event_type='refund.created' then
    if v_refund_id is not null then
      update public.refunds set status='pending'
       where gateway_refund_id=v_refund_id and status in ('requested','pending');
    end if;
  end if;

  update public.payment_events set processed_at=now() where id=v_event_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','payment.'||p_event_type,'payment_order',v_order.id::text,
    jsonb_build_object('external_event_id',p_external_event_id,'amount_paise',p_amount_paise,
      'gateway_payment_id',v_payment_id,'gateway_refund_id',v_refund_id,
      'gateway',coalesce(v_gateway,'razorpay')));
  return json_build_object('duplicate',false,'moved_money',v_moved,'order_id',v_order.id,
                           'seated',v_seated > 0);
end;
$$;

comment on function public.record_payment_event(text, text, text, integer, boolean, jsonb, text, text, text) is
  '267 + 285. The only door money moves through. p_gateway NULL is the pre-285 caller (Razorpay or the mock) and reads Razorpay payload paths; a named provider passes its payment/refund ids explicitly, only ever matches its own orders, and its ids are checked against payment_gateways.';

revoke all on function public.record_payment_event(text, text, text, integer, boolean, jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.record_payment_event(text, text, text, integer, boolean, jsonb, text, text, text) to service_role;

-- ── the refund id the provider returned, checked against the ORDER's provider ──
create or replace function public.record_refund_gateway_result(
  p_refund_id uuid,
  p_gateway_refund_id text,
  p_success boolean,
  p_error text default null
)
returns void language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_refund public.refunds%rowtype;
  v_attempt integer;
  v_final boolean;
  v_next timestamptz;
  v_gateway text;
begin
  select * into v_refund from public.refunds where id=p_refund_id for update;
  if not found then raise exception 'NOT_FOUND: refund not found'; end if;

  -- Migration 075 grants this function to service_role only. Keep the
  -- identity check as defence in depth if grants are ever widened later.
  if v_uid is not null and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if v_refund.status='processed' then
    -- A late synchronous provider response after the signed processed
    -- webhook is harmless. Do not move a terminal row backwards.
    return;
  end if;

  v_attempt := coalesce(v_refund.gateway_submit_attempts,0) + 1;

  if p_success then
    -- 285: the shape THIS order's provider issues. Razorpay (every pre-285
    -- order) is still `^rfnd_[A-Za-z0-9]+$`.
    select o.gateway into v_gateway from public.payment_orders o where o.id = v_refund.order_id;
    if p_gateway_refund_id is null
       or not public.payment_gateway_id_ok(coalesce(v_gateway,'razorpay'), 'refund', p_gateway_refund_id) then
      raise exception 'VALIDATION_FAILED: invalid gateway refund id';
    end if;
    update public.refunds
       set gateway_refund_id=p_gateway_refund_id,
           status='pending',
           gateway_submit_state='submitted',
           gateway_submit_attempts=v_attempt,
           last_gateway_submit_at=now(),
           next_gateway_submit_at=null,
           gateway_submit_error=null
     where id=p_refund_id;
    v_final := false;
    v_next := null;
  else
    v_final := v_attempt >= coalesce(v_refund.gateway_submit_max_attempts,5);
    v_next := case
      when v_final then null
      when v_attempt=1 then now() + interval '1 minute'
      when v_attempt=2 then now() + interval '5 minutes'
      when v_attempt=3 then now() + interval '15 minutes'
      when v_attempt=4 then now() + interval '1 hour'
      else now() + interval '6 hours'
    end;

    update public.refunds
       set status=case when v_final then 'failed' else 'pending' end,
           gateway_submit_state=case when v_final then 'exhausted' else 'retry_due' end,
           gateway_submit_attempts=v_attempt,
           last_gateway_submit_at=now(),
           next_gateway_submit_at=v_next,
           gateway_submit_error=left(coalesce(p_error,'provider submission failed'),1000)
     where id=p_refund_id;
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,case when public.is_admin() then 'admin' else 'system' end,
    case when p_success then 'refund.gateway_submitted'
         when v_final then 'refund.gateway_exhausted'
         else 'refund.gateway_retry_scheduled' end,
    'refund',p_refund_id::text,left(p_error,1000),
    jsonb_build_object('gateway_refund_id',p_gateway_refund_id,
                       'attempt',v_attempt,'final',coalesce(v_final,false),
                       'next_retry_at',v_next));
end;
$$;

revoke all on function public.record_refund_gateway_result(uuid,text,boolean,text) from public;
revoke execute on function public.record_refund_gateway_result(uuid,text,boolean,text) from anon, authenticated;
grant execute on function public.record_refund_gateway_result(uuid,text,boolean,text) to service_role;

-- ── a second capture's payment id, checked against the order's provider ──
create or replace function public.queue_second_capture_refund(
  p_order_id           uuid,
  p_gateway_payment_id text,
  p_amount_paise       integer,
  p_external_event_id  text
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_order public.payment_orders%rowtype;
  v_key   text := 'second_capture:' || coalesce(p_gateway_payment_id, '');
  v_id    uuid;
begin
  select * into v_order from public.payment_orders where id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;
  -- 285: the order's provider decides the shape (Razorpay: `^pay_`, as 267).
  if p_gateway_payment_id is null
     or not public.payment_gateway_id_ok(coalesce(v_order.gateway,'razorpay'), 'payment', p_gateway_payment_id) then
    raise exception 'VALIDATION_FAILED: a second capture needs its own gateway payment id';
  end if;
  if coalesce(p_amount_paise, 0) <= 0 then
    raise exception 'VALIDATION_FAILED: a second capture needs an amount';
  end if;
  if v_order.gateway_payment_id is not distinct from p_gateway_payment_id then
    raise exception 'CONFLICT: that is this order''s own payment, not a second one';
  end if;

  select f.id into v_id from public.refunds f
   where f.order_id = p_order_id and f.intent_key = v_key;
  if found then
    return v_id;
  end if;

  insert into public.refunds
    (order_id, amount_paise, reason, status, requested_by, reason_code, payee_user_id,
     intent_key, gateway_payment_id, gateway_submit_state, gateway_submit_attempts,
     gateway_submit_max_attempts, next_gateway_submit_at)
  values
    (p_order_id, p_amount_paise,
     'A second payment was captured for an order already paid; it goes back in full',
     'pending', null, 'duplicate_charge', coalesce(v_order.payer_user_id, v_order.learner_id),
     v_key, p_gateway_payment_id, 'queued', 0, 5, now())
  on conflict do nothing
  returning id into v_id;

  if v_id is null then
    select f.id into v_id from public.refunds f
     where f.order_id = p_order_id and f.intent_key = v_key;
    return v_id;
  end if;

  insert into public.audit_log(actor_id, actor_role, action, entity_type, entity_id, reason, metadata)
  values (null, 'system', 'refund.queued', 'payment_order', p_order_id::text,
          'A second payment was captured for an order already paid',
          jsonb_build_object('refund_id', v_id, 'amount_paise', p_amount_paise,
                             'reason_code', 'duplicate_charge', 'intent_key', v_key,
                             'gateway_payment_id', p_gateway_payment_id,
                             'external_event_id', p_external_event_id,
                             'payee_user_id', coalesce(v_order.payer_user_id, v_order.learner_id)));

  return v_id;
end;
$$;

revoke all on function public.queue_second_capture_refund(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.queue_second_capture_refund(uuid, text, integer, text) to service_role;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 1 · shape, seed, RLS, grants and id formats — never skipped
-- ═══════════════════════════════════════════════════════════════════════
do $$
begin
  if (select active_gateway from public.payment_gateway_settings where id) is not null then
    raise exception '285: the setting must ship NULL (follow PAYMENTS_GATEWAY) - what every deploy does today';
  end if;
  if (select count(*) from public.payment_gateway_settings) <> 1 then
    raise exception '285: payment_gateway_settings must hold exactly one row';
  end if;
  if (select count(*) from public.payment_gateways) < 5 then
    raise exception '285: every registry provider must have a payment_gateways row';
  end if;

  if not (select c.relrowsecurity from pg_class c where c.oid = 'public.payment_gateway_settings'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.payment_gateway_checks'::regclass)
     or not (select c.relrowsecurity from pg_class c where c.oid = 'public.payment_gateways'::regclass) then
    raise exception '285: RLS is off on a 285 table';
  end if;

  if has_table_privilege('authenticated', 'public.payment_gateway_settings', 'update')
     or has_table_privilege('authenticated', 'public.payment_gateway_settings', 'insert')
     or has_table_privilege('authenticated', 'public.payment_gateway_checks', 'insert')
     or has_table_privilege('authenticated', 'public.payment_gateway_checks', 'update')
     or has_table_privilege('authenticated', 'public.payment_gateway_checks', 'delete')
     or has_table_privilege('authenticated', 'public.payment_gateways', 'update') then
    raise exception '285: a client role holds a write privilege on a 285 table';
  end if;

  if has_function_privilege('anon', 'public.admin_set_active_payment_gateway(text,text)', 'execute') then
    raise exception '285: anon can execute the provider switch';
  end if;
  if has_function_privilege('authenticated', 'public.record_payment_gateway_check(uuid,text,text,boolean,text)', 'execute')
     or has_function_privilege('anon', 'public.record_payment_gateway_check(uuid,text,text,boolean,text)', 'execute') then
    raise exception '285: a client role can record a provider check - only the server that ran it may';
  end if;
  if has_function_privilege('authenticated', 'public.record_payment_event(text,text,text,integer,boolean,jsonb,text,text,text)', 'execute') then
    raise exception '285: a client role can reach the money door';
  end if;
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname in ('record_payment_event', 'attach_gateway_order')
              group by p.proname having count(*) > 1) then
    raise exception '285: an old overload of record_payment_event / attach_gateway_order survived';
  end if;

  -- Razorpay is exactly the pre-285 shape; NULL means Razorpay.
  if not public.payment_gateway_id_ok(null, 'payment', 'pay_ABC123')
     or not public.payment_gateway_id_ok('razorpay', 'refund', 'rfnd_ABC123')
     or public.payment_gateway_id_ok('razorpay', 'payment', 'pay_with_underscores')
     or public.payment_gateway_id_ok('razorpay', 'payment', '12345') then
    raise exception '285: Razorpay id formats differ from 069/138/267';
  end if;
  if not public.payment_gateway_id_ok('cashfree', 'payment', '5114910386994')
     or public.payment_gateway_id_ok('cashfree', 'payment', 'pay_ABC123')
     or not public.payment_gateway_id_ok('cashfree', 'refund', '0b6f2c64-5a3e-4c2b-9d1e-7f8a9b0c1d2e')
     or public.payment_gateway_id_ok('cashfree', 'refund', 'rfnd_ABC123') then
    raise exception '285: Cashfree id formats are wrong';
  end if;
  if public.payment_gateway_id_ok('payu', 'payment', 'anything')
     or public.payment_gateway_id_ok('nonesuch', 'payment', 'pay_ABC123') then
    raise exception '285: an unimplemented or unknown provider accepted an id';
  end if;
end $$;

-- ═══════════════════════════════════════════════════════════════════════
--  PROOF 2 · the switch, as nobody, as a non-admin and as a platform admin;
--  the check recorder refuses a session; sticky binding. Rolled back.
-- ═══════════════════════════════════════════════════════════════════════
do $$
declare
  v_admin   uuid := gen_random_uuid();
  v_granter uuid := gen_random_uuid();
  v_user    uuid := gen_random_uuid();
  v_res     json;
  v_n       int;
begin
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    begin
      perform public.admin_set_active_payment_gateway('cashfree', 'signed-out probe');
      raise exception '285: a signed-out caller switched the payment provider';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_user::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);
    begin
      perform public.admin_set_active_payment_gateway('cashfree', 'non-admin probe');
      raise exception '285: a non-admin switched the payment provider';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' and sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;

    -- A platform admin, built the way 005's guard demands.
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    insert into auth.users (id) values (v_granter), (v_admin);
    insert into public.admin_email_domains (domain, note)
      values ('gateway285-probe.invalid', '285 proof, rolled back') on conflict (domain) do nothing;
    insert into public.profiles (id, full_name, email, is_internal) values
      (v_granter, 'Gateway 285 probe granter', 'granter@gateway285-probe.invalid', true),
      (v_admin, 'Gateway 285 probe admin', 'admin@gateway285-probe.invalid', true)
      on conflict (id) do update set full_name = excluded.full_name, email = excluded.email, is_internal = true;
    insert into public.role_memberships (user_id, role, status, granted_by)
      values (v_admin, 'admin', 'active', v_granter)
      on conflict (user_id, role) do update set status = 'active', granted_by = excluded.granted_by;
    insert into public.admin_profiles (user_id, granted_by, scopes)
      values (v_admin, v_granter, array['platform']::text[])
      on conflict (user_id) do update set scopes = array['platform']::text[], granted_by = excluded.granted_by;

    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);

    -- The check recorder refuses a session, even a platform admin's.
    begin
      perform public.record_payment_gateway_check(v_admin, 'cashfree', 'test', true, 'forged from a browser');
      raise exception '285: a signed-in session recorded a provider check';
    exception when others then
      if sqlerrm not like 'FORBIDDEN%' then raise; end if;
    end;

    begin
      perform public.admin_set_active_payment_gateway('payu', 'trying an unimplemented provider');
      raise exception '285: an unimplemented provider was selected';
    exception when others then
      if sqlerrm not like 'GATEWAY_NOT_IMPLEMENTED%' then raise; end if;
    end;
    begin
      perform public.admin_set_active_payment_gateway('cashfree', 'no check has run');
      raise exception '285: an unverified provider was selected';
    exception when others then
      if sqlerrm not like 'GATEWAY_NOT_VERIFIED%' then raise; end if;
    end;
    begin
      perform public.admin_set_active_payment_gateway('cashfree', ' x ');
      raise exception '285: the switch accepted a one-character reason';
    exception when others then
      if sqlerrm not like 'REASON_REQUIRED%' then raise; end if;
    end;

    -- The server records a FAILED check: still refused.
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    perform public.record_payment_gateway_check(v_admin, 'cashfree', 'test', false, 'keys rejected (proof)');
    begin
      perform public.record_payment_gateway_check(v_user, 'cashfree', 'test', true, 'not an admin');
      raise exception '285: a check was recorded for somebody without the platform scope';
    exception when others then
      if sqlerrm not like 'SCOPE_REQUIRED%' then raise; end if;
    end;

    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    begin
      perform public.admin_set_active_payment_gateway('cashfree', 'the check failed');
      raise exception '285: a provider whose newest check FAILED was selected';
    exception when others then
      if sqlerrm not like 'GATEWAY_NOT_VERIFIED%' then raise; end if;
    end;

    -- A passing check, then the switch, then back to following the env var.
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    perform public.record_payment_gateway_check(v_admin, 'cashfree', 'test', true, 'keys accepted (proof)');

    perform set_config('request.jwt.claim.sub', v_admin::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
    v_res := public.admin_set_active_payment_gateway(' Cashfree ', 'Razorpay suspended us (proof)');
    if v_res->>'activeGateway' is distinct from 'cashfree'
       or (select active_gateway from public.payment_gateway_settings where id) is distinct from 'cashfree' then
      raise exception '285: the switch did not move to cashfree (%)', v_res::text;
    end if;
    v_res := public.admin_set_active_payment_gateway(null, 'back to the deploy default (proof)');
    if (select active_gateway from public.payment_gateway_settings where id) is not null then
      raise exception '285: clearing the switch did not return to NULL';
    end if;

    select count(*) into v_n from public.audit_log a
     where a.actor_id = v_admin and a.action = 'payment_gateway.active_set';
    if v_n <> 2 then
      raise exception '285: expected two audit rows for the switch, found %', v_n;
    end if;
    select count(*) into v_n from public.audit_log a
     where a.actor_id = v_admin and a.action = 'payment_gateway.checked';
    if v_n <> 2 then
      raise exception '285: expected two audit rows for the checks, found %', v_n;
    end if;

    raise exception '285-proof-rollback';
  exception when others then
    if sqlerrm <> '285-proof-rollback' then raise; end if;
  end;

  if (select active_gateway from public.payment_gateway_settings where id) is not null then
    raise exception '285: the switch proof did not roll back';
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
