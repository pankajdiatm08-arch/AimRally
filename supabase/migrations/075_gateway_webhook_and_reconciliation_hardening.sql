-- ═══════════════════════════════════════════════════════════════════════
-- 075 — GATEWAY WEBHOOK + DAILY RECONCILIATION HARDENING
--
-- 1. A browser/anonymous client must never be able to assert that a payment
--    signature was valid. Gateway event recording is service-role-only.
-- 2. Refund submission bookkeeping is also service-role-only.
-- 3. Distinct webhook event types on one payment/refund are processed once
--    each; the adapter supplies event-type + entity-id as the external key.
-- 4. Daily reconciliation compares the selected day, not every historical
--    order against a one-day provider report.
-- ═══════════════════════════════════════════════════════════════════════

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
  v_moved boolean := false;
begin
  if not coalesce(p_signature_valid,false) then
    insert into public.payment_events
      (external_event_id,event_type,amount_paise,signature_valid,payload,error)
    values
      ('rejected:'||coalesce(nullif(p_external_event_id,''),'unknown')||':'||
       extract(epoch from clock_timestamp())::text,
       p_event_type,p_amount_paise,false,coalesce(p_payload,'{}'::jsonb),'signature invalid');
    raise exception 'FORBIDDEN: webhook signature is not valid';
  end if;

  if nullif(trim(coalesce(p_external_event_id,'')),'') is null then
    raise exception 'VALIDATION_FAILED: signed gateway event has no stable id';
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
  values(p_external_event_id,v_order.id,p_event_type,p_amount_paise,true,coalesce(p_payload,'{}'::jsonb))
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
    v_moved := true;

  elsif p_event_type='payment.failed' then
    update public.payment_orders set status='failed'
     where id=v_order.id and status in ('created','attempted');
    v_moved := found;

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
    v_moved := true;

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
      'gateway_payment_id',v_payment_id,'gateway_refund_id',v_refund_id));
  return json_build_object('duplicate',false,'moved_money',v_moved,'order_id',v_order.id);
end;
$$;

revoke all on function public.record_payment_event(text,text,text,integer,boolean,jsonb) from public;
grant execute on function public.record_payment_event(text,text,text,integer,boolean,jsonb) to service_role;

-- The browser creates a refund intent through request_refund. Only the
-- trusted server may attach the provider result after the outbound API call.
revoke all on function public.record_refund_gateway_result(uuid,text,boolean,text) from public;
revoke execute on function public.record_refund_gateway_result(uuid,text,boolean,text) from authenticated;
grant execute on function public.record_refund_gateway_result(uuid,text,boolean,text) to service_role;

create or replace function public.run_reconciliation(
  p_run_date date,
  p_gateway  text,
  p_rows     jsonb
)
returns json language plpgsql security definer set search_path=public as $$
declare
  v_run uuid;
  v_compared int := 0;
  v_matched int := 0;
  v_diff int := 0;
  v_row jsonb;
  v_order public.payment_orders%rowtype;
  v_their text;
  v_their_amt integer;
  v_their_ref integer;
  v_kind text;
begin
  if not public.has_scope('finance') then raise exception 'SCOPE_REQUIRED'; end if;
  if p_run_date is null then raise exception 'VALIDATION_FAILED'; end if;
  if p_gateway is null or length(trim(p_gateway))<2 then raise exception 'VALIDATION_FAILED'; end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' then raise exception 'VALIDATION_FAILED'; end if;

  insert into public.reconciliation_runs(run_date,gateway)
  values(p_run_date,p_gateway)
  on conflict(run_date,gateway) do update set status='running',started_at=now(),finished_at=null,
    compared=0,matched=0,discrepancies=0,error=null
  returning id into v_run;

  delete from public.reconciliation_discrepancies where run_id=v_run;

  for v_row in select * from jsonb_array_elements(p_rows)
  loop
    v_compared:=v_compared+1;
    v_their:=v_row->>'status';
    v_their_amt:=nullif(v_row->>'amount_paise','')::integer;
    v_their_ref:=coalesce(nullif(v_row->>'refunded_paise','')::integer,0);
    v_kind:=null;

    select * into v_order from public.payment_orders
     where gateway_order_id=v_row->>'gateway_order_id';

    if not found then
      v_kind:='missed_webhook';
    elsif v_their_amt is not null and v_their_amt<>v_order.amount_paise then
      v_kind:='amount_mismatch';
    elsif v_their in ('captured','paid') and v_order.status in ('created','attempted') then
      v_kind:='missed_webhook';
    elsif v_their='failed' and v_order.status in ('created','attempted') then
      v_kind:='missed_webhook';
    elsif v_their_ref>coalesce(v_order.refunded_paise,0) then
      v_kind:='unrecorded_refund';
    end if;

    if v_kind is null then
      v_matched:=v_matched+1;
    else
      insert into public.reconciliation_discrepancies
        (run_id,order_id,gateway_order_id,kind,our_state,their_state,our_amount_paise,their_amount_paise)
      values(v_run,v_order.id,v_row->>'gateway_order_id',v_kind,v_order.status,v_their,
        v_order.amount_paise,v_their_amt)
      on conflict(run_id,kind,gateway_order_id) do nothing;
      v_diff:=v_diff+1;
    end if;
  end loop;

  -- The provider report is daily. Comparing it with every historical order
  -- creates a false phantom for every earlier payment; scope our-side checks
  -- to the same UTC creation date. Older-order refunds are still compared
  -- when the provider includes them in p_rows.
  for v_order in
    select o.* from public.payment_orders o
    where o.status in ('paid_held','released','partially_refunded','refunded')
      and o.gateway=p_gateway and o.gateway_order_id is not null
      and o.created_at::date=p_run_date
      and not exists(
        select 1 from jsonb_array_elements(p_rows) r
        where r->>'gateway_order_id'=o.gateway_order_id
      )
  loop
    v_compared:=v_compared+1;
    insert into public.reconciliation_discrepancies
      (run_id,order_id,gateway_order_id,kind,our_state,their_state,our_amount_paise,their_amount_paise)
    values(v_run,v_order.id,v_order.gateway_order_id,'phantom_order',v_order.status,null,
      v_order.amount_paise,null)
    on conflict(run_id,kind,gateway_order_id) do nothing;
    v_diff:=v_diff+1;
  end loop;

  update public.reconciliation_runs set compared=v_compared,matched=v_matched,discrepancies=v_diff,
    status=case when v_diff=0 then 'clean' else 'discrepancies_found' end,finished_at=now()
  where id=v_run;

  return json_build_object('run_id',v_run,'compared',v_compared,'matched',v_matched,
    'discrepancies',v_diff,'status',case when v_diff=0 then 'clean' else 'discrepancies_found' end);
end;
$$;

revoke all on function public.run_reconciliation(date,text,jsonb) from public;
grant execute on function public.run_reconciliation(date,text,jsonb) to authenticated,service_role;
