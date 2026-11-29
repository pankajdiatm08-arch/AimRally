-- ═══════════════════════════════════════════════════════════════════════
-- 137 — REFUND RESERVATION + WEBHOOK AMOUNT BINDING
--
-- A refund intent is money already promised even before the provider's
-- processed webhook increments payment_orders.refunded_paise. Reserve all
-- pending intents under the locked order row, and bind a known provider
-- refund id to the exact local amount when the webhook arrives.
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
  v_pending integer := 0;
  v_available integer := 0;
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
  -- A submitted refund does not increment refunded_paise until the signed
  -- gateway webhook arrives. Pending intents are nevertheless already
  -- committed money: count them while the ORDER ROW IS LOCKED so two
  -- requests cannot reserve the same refundable balance.
  select coalesce(sum(r.amount_paise), 0)::integer
    into v_pending
    from public.refunds r
   where r.order_id = p_order_id
     and r.status = 'pending';
  v_available := greatest(0, v_order.amount_paise - v_order.refunded_paise - v_pending);
  if p_amount_paise <= 0 or p_amount_paise > v_available then
    raise exception 'VALIDATION_FAILED: refund exceeds the unreserved refundable balance';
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
                       'tax_reversed_paise', coalesce(v_tax, 0),
                       'pending_refund_paise_before', v_pending)::jsonb);

  return json_build_object('refund_id', v_refund, 'amount_paise', p_amount_paise,
                           'credit_note', v_label, 'reason_code', v_code,
                           'payee_user_id', v_order.payer_user_id,
                           'tax_reversed_paise', coalesce(v_tax, 0));
end;
$$;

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
  v_refund public.refunds%rowtype;
  v_refund_known boolean := false;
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
    select * into v_order from public.payment_orders where gateway_order_id=p_gateway_order_id for update;
  end if;
  if v_order.id is null and v_payment_id is not null then
    select * into v_order from public.payment_orders where gateway_payment_id=v_payment_id for update;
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
    -- Bind a known gateway refund to the EXACT local intent. The gateway is
    -- the source of truth that money moved, but a signed event for 7,000
    -- paise must never satisfy our 6,000-paise intent merely because the
    -- order still has enough aggregate balance.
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
        -- Economic idempotency as well as delivery idempotency. Even if a
        -- provider somehow emits a second event id for the same refund id,
        -- do not add the same money twice.
        if v_refund.status='processed' then
          update public.payment_events set processed_at=now(),error='economic duplicate refund' where id=v_event_id;
          return json_build_object('duplicate',true,'moved_money',false,'order_id',v_order.id);
        end if;
      end if;
    end if;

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
