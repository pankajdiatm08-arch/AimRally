-- ═══════════════════════════════════════════════════════════════════════
--  069 — RAZORPAY CHECKOUT / REFUND COMPLETION
--
--  A Razorpay order id is not a payment id. Refunds must target the
--  captured payment (`pay_...`), while checkout is created against the
--  order (`order_...`). Store both, but only after a signed webhook.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.payment_orders
  add column if not exists gateway_payment_id text;

create unique index if not exists idx_payment_orders_gateway_payment
  on public.payment_orders(gateway_payment_id)
  where gateway_payment_id is not null;

comment on column public.payment_orders.gateway_payment_id is
  'Aggregator payment id learned from a signed webhook. Required for a Razorpay refund; never accepted from an unverified browser response.';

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
  v_order public.payment_orders%rowtype;
begin
  select * into v_refund from public.refunds where id=p_refund_id for update;
  if not found then raise exception 'NOT_FOUND: refund not found'; end if;
  select * into v_order from public.payment_orders where id=v_refund.order_id;

  if v_uid is not null
     and v_uid <> coalesce(v_order.payer_user_id,v_order.learner_id)
     and v_uid <> v_order.learner_id
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if p_success then
    if p_gateway_refund_id is null or p_gateway_refund_id !~ '^rfnd_[A-Za-z0-9]+$' then
      raise exception 'VALIDATION_FAILED: invalid gateway refund id';
    end if;
    update public.refunds
       set gateway_refund_id=p_gateway_refund_id, status='pending'
     where id=p_refund_id;
  else
    update public.refunds set status='failed' where id=p_refund_id;
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,case when public.is_admin() then 'admin' else null end,
    case when p_success then 'refund.gateway_submitted' else 'refund.gateway_failed' end,
    'refund',p_refund_id::text,left(p_error,1000),
    jsonb_build_object('gateway_refund_id',p_gateway_refund_id));
end;
$$;

revoke all on function public.record_refund_gateway_result(uuid,text,boolean,text) from public;
grant execute on function public.record_refund_gateway_result(uuid,text,boolean,text) to authenticated, service_role;

-- Redefine the existing six-argument function; callers do not change.
-- The payload is trusted only after the HMAC verdict above it has passed.
create or replace function public.record_payment_event(
  p_external_event_id text,
  p_gateway_order_id  text,
  p_event_type        text,
  p_amount_paise      integer,
  p_signature_valid   boolean,
  p_payload           jsonb
)
returns json language plpgsql security definer set search_path=public as $$
declare
  v_order public.payment_orders%rowtype;
  v_event_id bigint;
  v_payment_id text;
  v_refund_id text;
  v_remaining integer;
begin
  if not coalesce(p_signature_valid,false) then
    insert into public.payment_events
      (external_event_id,event_type,amount_paise,signature_valid,payload,error)
    values
      ('rejected:'||coalesce(p_external_event_id,'unknown')||':'||extract(epoch from clock_timestamp())::text,
       p_event_type,p_amount_paise,false,p_payload,'signature invalid');
    raise exception 'FORBIDDEN: webhook signature is not valid';
  end if;

  v_payment_id := coalesce(
    p_payload #>> '{payload,payment,entity,id}',
    p_payload #>> '{payload,refund,entity,payment_id}'
  );
  v_refund_id := p_payload #>> '{payload,refund,entity,id}';

  if p_gateway_order_id is not null then
    select * into v_order from public.payment_orders where gateway_order_id=p_gateway_order_id;
  end if;
  if v_order.id is null and v_payment_id is not null then
    select * into v_order from public.payment_orders where gateway_payment_id=v_payment_id;
  end if;

  insert into public.payment_events
    (external_event_id,order_id,event_type,amount_paise,signature_valid,payload)
  values(p_external_event_id,v_order.id,p_event_type,p_amount_paise,true,p_payload)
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
    if v_payment_id is null or v_payment_id !~ '^pay_[A-Za-z0-9]+$' then
      update public.payment_events set processed_at=now(),error='missing payment id' where id=v_event_id;
      raise exception 'CONFLICT: signed payment event has no payment id';
    end if;
    update public.payment_orders
       set status='paid_held',paid_at=coalesce(paid_at,now()),
           gateway_payment_id=coalesce(gateway_payment_id,v_payment_id)
     where id=v_order.id and status in ('created','attempted','paid_held');
    update public.session_participants set seat_status='confirmed'
     where session_id=v_order.session_id and user_id=v_order.learner_id;

  elsif p_event_type='payment.failed' then
    update public.payment_orders set status='failed'
     where id=v_order.id and status in ('created','attempted');

  elsif p_event_type='refund.processed' then
    v_remaining := greatest(0,v_order.amount_paise-v_order.refunded_paise);
    if p_amount_paise is null or p_amount_paise <= 0 or p_amount_paise > v_remaining then
      update public.payment_events set processed_at=now(),error='invalid refund amount' where id=v_event_id;
      raise exception 'CONFLICT: refund amount exceeds remaining captured amount';
    end if;
    update public.payment_orders
       set refunded_paise=refunded_paise+p_amount_paise,
           status=case when refunded_paise+p_amount_paise>=amount_paise then 'refunded' else 'partially_refunded' end
     where id=v_order.id;
    if v_refund_id is not null then
      update public.refunds set status='processed',processed_at=coalesce(processed_at,now())
       where gateway_refund_id=v_refund_id;
    end if;
  end if;

  update public.payment_events set processed_at=now() where id=v_event_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','payment.'||p_event_type,'payment_order',v_order.id::text,
    jsonb_build_object('external_event_id',p_external_event_id,'amount_paise',p_amount_paise,
                       'gateway_payment_id',v_payment_id,'gateway_refund_id',v_refund_id));
  return json_build_object('duplicate',false,'moved_money',true,'order_id',v_order.id);
end;
$$;
