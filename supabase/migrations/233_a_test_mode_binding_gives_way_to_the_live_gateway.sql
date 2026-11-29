-- ═══════════════════════════════════════════════════════════════════════
--  233 — A TEST-MODE BINDING GIVES WAY TO THE LIVE GATEWAY
-- ═══════════════════════════════════════════════════════════════════════
--
--  Found on the Supabase QA project on 4 Oct 2026, by the first checkout ever
--  driven against REAL Razorpay test keys through the app.
--
--  A learner who started a checkout while the environment ran in dry run has
--  an unpaid order bound to the MOCK aggregator's id (`mock_order_…`).
--  `startCheckout` is idempotent and reuses an existing binding, and 183's
--  `attach_gateway_order` refuses to replace one — so after the switch to the
--  live gateway that learner was handed `mock_order_…` forever. Razorpay's
--  payment sheet rejects an id it never issued: the learner could not pay,
--  and nothing would ever un-stick them.
--
--  THE RULE, AND WHY IT IS SAFE. A binding may be REPLACED only when all
--  three hold:
--    · the current binding is the mock aggregator's (`mock_order_` prefix,
--      the only shape `mockProvider.createOrder` issues),
--    · the new one is not,
--    · the order is still unpaid (`created`, `attempted` or `failed`).
--  A mock id has never had real money behind it, so nothing can be orphaned.
--  Everything else 183 refuses is still refused, word for word: a live
--  binding is never replaced, never by a mock one, and a paid order is never
--  re-bound at all.
--
--  The body is 183's with exactly that branch added.
-- ═══════════════════════════════════════════════════════════════════════

create or replace function public.attach_gateway_order(
  p_order_id uuid,
  p_gateway_order_id text
)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_order public.payment_orders%rowtype;
  v_owner uuid;
begin
  if coalesce(trim(p_gateway_order_id), '') = '' then
    raise exception 'VALIDATION_FAILED: a gateway order id is required';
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
      return json_build_object('order_id', v_order.id,
                               'gateway_order_id', v_order.gateway_order_id,
                               'bound', false);
    end if;
    -- 233: the one replacement allowed — see the header.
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

-- `create or replace` keeps the grants; restated so the file says what it is.
revoke all on function public.attach_gateway_order(uuid, text) from public, anon;
grant execute on function public.attach_gateway_order(uuid, text) to authenticated, service_role;

-- ── Proof, against whatever orders exist, rolled back ───────────────────────
-- Skips with a notice on an empty database (production): nothing to rebind.
do $proof$
declare
  v_unpaid uuid;
  v_paid   uuid;
  v_res    json;
begin
  select id into v_unpaid from public.payment_orders
   where status in ('created', 'attempted', 'failed') and gateway_order_id like 'mock\_order\_%' escape '\'
   limit 1;
  select id into v_paid from public.payment_orders
   where status not in ('created', 'attempted', 'failed') and gateway_order_id like 'mock\_order\_%' escape '\'
   limit 1;
  if v_unpaid is null and v_paid is null then
    raise notice '233: no mock-bound order to prove against here — proof skipped';
    return;
  end if;

  begin
    if v_unpaid is not null then
      v_res := public.attach_gateway_order(v_unpaid, 'order_233proofLIVE');
      if v_res->>'gateway_order_id' is distinct from 'order_233proofLIVE' then
        raise exception '233 PROOF FAILED: an unpaid mock binding was not replaced';
      end if;
      -- Now live-bound: another live id, and a mock id, must both be refused.
      begin
        perform public.attach_gateway_order(v_unpaid, 'order_233proofOTHER');
        raise exception '233 PROOF FAILED: a live binding was replaced';
      exception when others then
        if sqlerrm not like 'CONFLICT%' then raise; end if;
      end;
      begin
        perform public.attach_gateway_order(v_unpaid, 'mock_order_233proofback');
        raise exception '233 PROOF FAILED: a live binding was replaced by a mock one';
      exception when others then
        if sqlerrm not like 'CONFLICT%' then raise; end if;
      end;
    end if;
    if v_paid is not null then
      begin
        perform public.attach_gateway_order(v_paid, 'order_233proofPAID');
        raise exception '233 PROOF FAILED: a PAID order was re-bound';
      exception when others then
        if sqlerrm not like 'CONFLICT%' then raise; end if;
      end;
    end if;
    raise exception 'rollback-233-proof';
  exception when others then
    if sqlerrm <> 'rollback-233-proof' then raise; end if;
  end;
  raise notice '233: rebind rule proven (unpaid mock → live allowed; live, mock-back and paid refused) and rolled back';
end
$proof$;
