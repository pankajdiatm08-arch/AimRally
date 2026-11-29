-- ═══════════════════════════════════════════════════════════════════════
-- 139 — ONE REFUND INTENT PATH FOR EVERY BUSINESS FLOW
--
-- Some older automatic paths inserted a refund and immediately advanced
-- payment_orders.refunded_paise even though no provider call had happened;
-- other paths only inserted the intent. At provider/webhook scale that is
-- unsafe: the ledger can claim money moved before Razorpay, and a later
-- signed refund webhook can then double-count or reject.
--
-- Every producer now queues the same idempotent refund intent. Migration 138
-- leases/submits those intents. ONLY a signed refund.processed webhook moves
-- refunded_paise and the order's financial status.
-- ═══════════════════════════════════════════════════════════════════════

alter table public.refunds
  add column if not exists intent_key text;

create unique index if not exists idx_refunds_order_intent_key
  on public.refunds(order_id,intent_key)
  where intent_key is not null;

comment on column public.refunds.intent_key is
  'Stable business idempotency key for automatic refund producers (non-delivery, dispute, replacement, volume-tier). Null for an intentionally separate manual refund request.';

-- Private DB primitive. It has no client grant: security-definer business
-- functions call it after THEY have established the authority for the event.
create or replace function public.queue_refund_intent_internal(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason text,
  p_reason_code text,
  p_requested_by uuid default null,
  p_intent_key text default null
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_order public.payment_orders%rowtype;
  v_refund public.refunds%rowtype;
  v_invoice public.invoices%rowtype;
  v_pending integer := 0;
  v_available integer := 0;
  v_code text := coalesce(p_reason_code,'admin_discretion');
  v_fy text;
  v_number integer;
  v_label text;
  v_bps integer := 0;
  v_taxable integer := 0;
  v_tax integer := 0;
begin
  if v_code not in ('policy_withdrawal','non_delivery','partial_delivery',
                    'chargeback','admin_discretion') then
    raise exception 'VALIDATION_FAILED: unknown refund reason code %',v_code;
  end if;
  if p_amount_paise is null or p_amount_paise <= 0 then
    raise exception 'VALIDATION_FAILED: refund must be greater than zero';
  end if;
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;

  select * into v_order from public.payment_orders where id=p_order_id for update;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.status not in ('paid_held','partially_refunded','released') then
    raise exception 'CONFLICT: only captured funds can be queued for refund';
  end if;

  -- Business-level idempotency BEFORE availability: the same scheduled
  -- event returning after a timeout gets the same intent instead of seeing
  -- its own reservation and failing as though it were a second refund.
  if nullif(trim(coalesce(p_intent_key,'')),'') is not null then
    select * into v_refund
      from public.refunds
     where order_id=p_order_id and intent_key=p_intent_key
     limit 1;
    if found then
      select cn.note_number into v_label from public.credit_notes cn
       where cn.refund_id=v_refund.id limit 1;
      return json_build_object('refund_id',v_refund.id,'amount_paise',v_refund.amount_paise,
        'credit_note',v_label,'reason_code',coalesce(v_refund.reason_code,v_code),
        'payee_user_id',v_refund.payee_user_id,'duplicate',true);
    end if;
  end if;

  select coalesce(sum(r.amount_paise),0)::integer into v_pending
    from public.refunds r
   where r.order_id=p_order_id and r.status='pending';
  v_available := greatest(0,v_order.amount_paise-v_order.refunded_paise-v_pending);
  if p_amount_paise > v_available then
    raise exception 'VALIDATION_FAILED: refund exceeds the unreserved refundable balance';
  end if;

  insert into public.refunds
    (order_id,amount_paise,reason,status,requested_by,reason_code,payee_user_id,
     intent_key,gateway_submit_state,gateway_submit_attempts,gateway_submit_max_attempts,
     next_gateway_submit_at)
  values
    (p_order_id,p_amount_paise,p_reason,'pending',p_requested_by,v_code,
     coalesce(v_order.payer_user_id,v_order.learner_id),nullif(trim(coalesce(p_intent_key,'')),''),
     'queued',0,5,now()+interval '2 minutes')
  returning * into v_refund;

  -- Credit-note numbering is serialized per financial year. The previous
  -- max(number)+1 code had a concurrency race under simultaneous refunds.
  select * into v_invoice from public.invoices where order_id=p_order_id;
  if found then
    v_fy := v_invoice.financial_year;
    perform pg_advisory_xact_lock(hashtext('credit_note:'||v_fy));
    select coalesce(max(number),0)+1 into v_number
      from public.credit_notes where financial_year=v_fy;
    v_label := 'MP/CN/'||v_fy||'/'||lpad(v_number::text,6,'0');
    v_bps := coalesce(v_invoice.tax_rate_bps,0);
    v_taxable := (p_amount_paise::bigint*10000)/(10000+v_bps);
    v_tax := p_amount_paise-v_taxable;
    insert into public.credit_notes
      (invoice_id,refund_id,financial_year,number,note_number,amount_paise,
       reason,taxable_value_paise,tax_rate_bps,tax_amount_paise)
    values
      (v_invoice.id,v_refund.id,v_fy,v_number,v_label,p_amount_paise,p_reason,
       v_taxable,v_bps,v_tax);
  end if;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(p_requested_by,null,'refund.queued','payment_order',p_order_id::text,p_reason,
    jsonb_build_object('refund_id',v_refund.id,'amount_paise',p_amount_paise,
      'reason_code',v_code,'intent_key',p_intent_key,
      'payee_user_id',coalesce(v_order.payer_user_id,v_order.learner_id),
      'pending_refund_paise_before',v_pending,'tax_reversed_paise',v_tax));

  return json_build_object('refund_id',v_refund.id,'amount_paise',p_amount_paise,
    'credit_note',v_label,'reason_code',v_code,
    'payee_user_id',coalesce(v_order.payer_user_id,v_order.learner_id),
    'tax_reversed_paise',v_tax,'duplicate',false);
end;
$$;

revoke all on function public.queue_refund_intent_internal(uuid,integer,text,text,uuid,text) from public;
revoke execute on function public.queue_refund_intent_internal(uuid,integer,text,text,uuid,text) from anon, authenticated;
-- No client/service_role grant on purpose. It is a private building block
-- invoked inside DB-owned security-definer business functions.

-- Manual payer/learner/admin request: authority here, money semantics in the
-- shared private primitive.
create or replace function public.request_refund(
  p_order_id uuid,
  p_amount_paise integer,
  p_reason text,
  p_reason_code text default null
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_order public.payment_orders%rowtype;
begin
  select * into v_order from public.payment_orders where id=p_order_id;
  if not found then raise exception 'NOT_FOUND: no such order'; end if;
  if v_order.learner_id<>v_uid
     and coalesce(v_order.payer_user_id,v_order.learner_id)<>v_uid
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if v_order.status not in ('paid_held','partially_refunded') then
    raise exception 'CONFLICT: only held funds can be refunded';
  end if;
  return public.queue_refund_intent_internal(
    p_order_id,p_amount_paise,p_reason,coalesce(p_reason_code,'admin_discretion'),v_uid,null
  );
end;
$$;

-- Non-delivery sweep: queue the refund owed; do NOT claim provider money has
-- moved. The retry worker submits it and refund.processed advances the order.
create or replace function public.auto_refund_session(p_session_id uuid)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_session public.sessions%rowtype;
  v_situation text;
  v_order record;
  v_quote json;
  v_intent json;
  v_amount integer;
  v_count integer := 0;
  v_total bigint := 0;
begin
  select * into v_session from public.sessions where id=p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  v_situation := case v_session.status
    when 'mentor_no_show' then 'mentor_no_show'
    when 'not_held' then 'not_held'
    when 'cancelled' then 'mentor_cancelled'
    else null end;
  if v_situation is null then
    return json_build_object('refunded',0,'queued',0,'reason','session was delivered');
  end if;

  for v_order in
    select * from public.payment_orders
     where session_id=p_session_id
       and status in ('paid_held','partially_refunded','released')
     for update
  loop
    v_quote := public.compute_refund(v_order.id,v_situation);
    v_amount := coalesce((v_quote->>'refund_paise')::integer,0);
    if v_amount<=0 then continue; end if;
    v_intent := public.queue_refund_intent_internal(
      v_order.id,v_amount,'automatic: '||coalesce(v_quote->>'basis','non-delivery'),
      'non_delivery',null,'non_delivery:'||p_session_id::text
    );
    if not coalesce((v_intent->>'duplicate')::boolean,false) then
      v_count := v_count+1;
      v_total := v_total+v_amount;
    end if;
  end loop;

  if v_count>0 then
    insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
    values(null,'system','refund.automatic_queued','session',p_session_id::text,
      jsonb_build_object('situation',v_situation,'orders',v_count,'total_paise',v_total));
  end if;
  -- `refunded` is retained for old callers as a count of refund work
  -- created; `queued` makes the new semantics explicit.
  return json_build_object('refunded',v_count,'queued',v_count,
    'total_paise',v_total,'situation',v_situation);
end;
$$;

-- Volume-tier credits are automatic platform obligations, not a refund that
-- should be authorized as though the newly-enrolling learner were every
-- other payer. Queue them under a stable per-price-step key.
create or replace function public.apply_volume_tier(p_session_id uuid) returns json
language plpgsql security definer set search_path=public as $$
declare
  v_base int;
  v_count int;
  v_ladder int;
  v_current int;
  v_credited int := 0;
  v_total_credit int := 0;
  r record;
  v_refund json;
begin
  select price_paise into v_base from public.sessions where id=p_session_id;
  if v_base is null then raise exception 'NOT_FOUND'; end if;
  if v_base=0 then return json_build_object('effective_price_paise',0,'credited',0); end if;

  select count(*) into v_count from public.session_participants
   where session_id=p_session_id and seat_status<>'released';
  v_ladder := coalesce(public.tier_price_for(p_session_id,v_count),v_base);
  select effective_price_paise into v_current from public.session_price_state
   where session_id=p_session_id;
  v_current := coalesce(v_current,v_base);
  if v_ladder>=v_current then
    return json_build_object('effective_price_paise',v_current,'credited',0);
  end if;

  insert into public.session_price_state(session_id,effective_price_paise,achieved_at_learners)
  values(p_session_id,v_ladder,v_count)
  on conflict(session_id) do update
    set effective_price_paise=excluded.effective_price_paise,
        achieved_at_learners=excluded.achieved_at_learners,
        updated_at=now();

  for r in
    select o.id,o.learner_id,o.amount_paise
      from public.payment_orders o
     where o.session_id=p_session_id
       and o.status in ('paid_held','partially_refunded','released')
       and o.amount_paise>v_ladder
  loop
    begin
      insert into public.tier_credits(session_id,order_id,learner_id,amount_paise,
        from_price_paise,to_price_paise)
      values(p_session_id,r.id,r.learner_id,r.amount_paise-v_ladder,
        r.amount_paise,v_ladder);
    exception when unique_violation then
      continue;
    end;

    v_refund := public.queue_refund_intent_internal(
      r.id,r.amount_paise-v_ladder,
      format('Volume tier reached: everyone now pays %s paise',v_ladder),
      'admin_discretion',null,'volume_tier:'||v_ladder::text
    );
    update public.tier_credits
       set refund_id=nullif(v_refund->>'refund_id','')::uuid
     where order_id=r.id and from_price_paise=r.amount_paise and to_price_paise=v_ladder;
    v_credited:=v_credited+1;
    v_total_credit:=v_total_credit+(r.amount_paise-v_ladder);
  end loop;

  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,metadata)
  values(null,'system','session.volume_tier_applied','session',p_session_id::text,
    json_build_object('price_paise',v_ladder,'learners',v_count,
      'credited_orders',v_credited,'total_credit_paise',v_total_credit));
  return json_build_object('effective_price_paise',v_ladder,'credited',v_credited,
    'total_credit_paise',v_total_credit);
end;
$$;

create or replace function public.resolve_dispute(
  p_dispute_id uuid,
  p_direction text,
  p_reason text
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_dispute public.session_disputes%rowtype;
  v_status text;
  v_refunded integer := 0;
  v_order record;
  v_amount integer;
begin
  perform public.require_scope('finance');
  if p_direction not in ('mentor','learners') then
    raise exception 'VALIDATION_FAILED: direction must be mentor or learners';
  end if;
  if p_reason is null or length(trim(p_reason))<10 then
    raise exception 'REASON_REQUIRED: a resolution without a reason is not reviewable';
  end if;
  select * into v_dispute from public.session_disputes where id=p_dispute_id for update;
  if not found then raise exception 'NOT_FOUND: no such dispute'; end if;
  if v_dispute.status not in ('gathering','open') then
    raise exception 'CONFLICT: this dispute is already resolved';
  end if;
  if public.is_session_party(v_dispute.session_id) then
    raise exception 'SEPARATION_OF_DUTIES: you are a party to this session';
  end if;
  v_status := case when p_direction='mentor' then 'upheld_mentor' else 'upheld_learners' end;

  if p_direction='learners' then
    for v_order in
      select * from public.payment_orders
       where session_id=v_dispute.session_id
         and status in ('paid_held','partially_refunded','released')
       for update
    loop
      v_amount := greatest(0,v_order.amount_paise-v_order.refunded_paise);
      if v_amount>0 then
        perform public.queue_refund_intent_internal(
          v_order.id,v_amount,'dispute upheld: '||p_reason,'non_delivery',v_uid,
          'dispute:'||p_dispute_id::text
        );
        v_refunded:=v_refunded+v_amount;
      end if;
    end loop;
    update public.sessions
       set status='cancelled',cancelled_reason='dispute upheld for learners'
     where id=v_dispute.session_id and status not in ('cancelled','completed');
  end if;

  update public.session_disputes
     set status=v_status,resolved_by=v_uid,resolution=p_reason,resolved_at=now()
   where id=p_dispute_id;
  insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
  values(v_uid,'admin','dispute.resolved','session_dispute',p_dispute_id::text,p_reason,
    json_build_object('direction',p_direction,'tranche',v_dispute.tranche,
      'refund_queued_paise',v_refunded)::jsonb);
  return json_build_object('dispute_id',p_dispute_id,'status',v_status,
    'refunded_paise',v_refunded,'refund_queued_paise',v_refunded);
end;
$$;

create or replace function public.respond_to_schedule_change(
  p_session_id uuid,
  p_response text
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_session public.sessions%rowtype;
  v_refund boolean;
  v_order public.payment_orders%rowtype;
  v_quote json;
  v_intent json;
  v_amount integer := 0;
  v_refund_id uuid;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_response not in ('accepted','withdrawn') then
    raise exception 'VALIDATION_FAILED: response must be accepted or withdrawn';
  end if;
  select * into v_session from public.sessions where id=p_session_id;
  if not found then raise exception 'NOT_FOUND: no such session'; end if;
  if not exists(select 1 from public.session_participants
    where session_id=p_session_id and user_id=v_uid and seat_status<>'released') then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  v_refund := (p_response='withdrawn') and v_session.price_paise>0;
  update public.session_participants
     set response=p_response,responded_at=now(),refund_required=v_refund,
         seat_status=case when p_response='withdrawn' then 'released' else seat_status end
   where session_id=p_session_id and user_id=v_uid;

  if v_refund then
    select * into v_order from public.payment_orders
     where session_id=p_session_id and learner_id=v_uid
       and status in ('paid_held','released','partially_refunded')
     order by created_at desc limit 1 for update;
    if found then
      v_quote:=public.compute_refund(v_order.id,'schedule_postponed');
      v_amount:=coalesce((v_quote->>'refund_paise')::integer,0);
      if v_amount>0 then
        v_intent:=public.queue_refund_intent_internal(
          v_order.id,v_amount,
          format('schedule change: %s',coalesce(v_quote->>'basis','class was moved')),
          'non_delivery',v_uid,'schedule_change:'||p_session_id::text
        );
        v_refund_id:=nullif(v_intent->>'refund_id','')::uuid;
        insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
        values(v_uid,'learner','refund.schedule_change_queued','payment_order',v_order.id::text,
          'learner withdrew after a schedule change',
          jsonb_build_object('session_id',p_session_id,'amount_paise',v_amount,'refund_id',v_refund_id));
      end if;
    end if;
  end if;
  return json_build_object('session_id',p_session_id,'response',p_response,
    'refund_required',v_refund,'refund_paise',v_amount,'refund_id',v_refund_id);
end;
$$;

create or replace function public.respond_to_replacement(
  p_session_id uuid,
  p_response text
)
returns json
language plpgsql security definer set search_path=public as $$
declare
  v_uid uuid := auth.uid();
  v_row public.session_replacements%rowtype;
  v_order public.payment_orders%rowtype;
  v_quote json;
  v_intent json;
  v_amount integer := 0;
begin
  if v_uid is null then raise exception 'UNAUTHENTICATED'; end if;
  if p_response not in ('accepted','declined') then
    raise exception 'VALIDATION_FAILED: response must be accepted or declined';
  end if;
  select * into v_row from public.session_replacements
   where session_id=p_session_id and status='accepted';
  if not found then raise exception 'NOT_FOUND: no replacement is awaiting your answer'; end if;
  if not exists(select 1 from public.session_participants
    where session_id=p_session_id and user_id=v_uid and seat_status<>'released') then
    raise exception 'NOT_A_PARTICIPANT';
  end if;

  if p_response='declined' then
    select * into v_order from public.payment_orders
     where session_id=p_session_id and learner_id=v_uid
       and status in ('paid_held','released','partially_refunded')
     order by created_at desc limit 1 for update;
    if found then
      v_quote:=public.compute_refund(v_order.id,'partial_delivery');
      v_amount:=coalesce((v_quote->>'refund_paise')::integer,0);
      if v_amount>0 then
        v_intent:=public.queue_refund_intent_internal(
          v_order.id,v_amount,
          format('replacement declined: %s',coalesce(v_quote->>'basis','undelivered portion')),
          'partial_delivery',v_uid,'replacement_declined:'||v_row.id::text
        );
        insert into public.audit_log(actor_id,actor_role,action,entity_type,entity_id,reason,metadata)
        values(v_uid,'learner','refund.replacement_declined_queued','payment_order',v_order.id::text,
          'learner declined the offered replacement mentor',
          jsonb_build_object('session_id',p_session_id,'amount_paise',v_amount,
            'refund_id',v_intent->>'refund_id'));
      end if;
    end if;
    update public.session_participants set seat_status='released'
     where session_id=p_session_id and user_id=v_uid;
  end if;

  insert into public.replacement_responses(replacement_id,learner_id,response,refund_paise)
  values(v_row.id,v_uid,p_response,v_amount)
  on conflict(replacement_id,learner_id) do nothing;
  return json_build_object('response',p_response,'refund_paise',v_amount);
end;
$$;

-- Re-assert client grants after replacing request_refund. Internal helper is
-- intentionally not exposed.
revoke all on function public.request_refund(uuid,integer,text,text) from public;
grant execute on function public.request_refund(uuid,integer,text,text) to authenticated;
