-- ═══════════════════════════════════════════════════════════════════════════
--  182 — No order created by the app could ever be captured. Silently.
-- ═══════════════════════════════════════════════════════════════════════════
--
-- ⚠️  `payment_orders` HAS EXACTLY ONE POLICY, AND IT IS `FOR SELECT`.
--
--     019 created `payment_orders_party_read` — a read policy — and nothing
--     since added an UPDATE policy. So this, in
--     `repositories/payments.ts#attachGatewayOrder`, ran through the
--     USER-SCOPED client:
--
--         update payment_orders
--            set gateway_order_id = ..., status = 'attempted'
--          where id = ...
--
--     RLS does not raise for an UPDATE with no permitted rows. It updates
--     ZERO ROWS and returns no error. `assertOk(error)` therefore passed, the
--     function returned void, and the caller had every reason to believe the
--     gateway order was bound.
--
--     It never was. `gateway_order_id` stayed NULL on every order the
--     application has ever created.
--
-- ⚠️  WHAT THAT COSTS IN PRODUCTION, EXACTLY.
--
--     `record_payment_event` (137) binds an incoming webhook by
--
--         select * from payment_orders where gateway_order_id = p_gateway_order_id
--
--     With NULL there, no webhook can ever match. The learner pays, Razorpay
--     captures, the webhook arrives signed and valid, and the function writes
--     `error = 'no matching order'` into `payment_events` and returns
--     `moved_money: false`. The order stays `created`, the seat stays
--     `reserved`, no invoice is issued, no notification is sent — and the
--     aggregator is holding the learner's money.
--
--     Measured, not reasoned: a real signed webhook against a freshly created
--     order returned `{"ok":true,"duplicate":false,"movedMoney":false}`.
--
-- ⚠️  WHY FOUR GREEN MONEY JOURNEYS NEVER SAW IT — THE USUAL REASON.
--
--     They capture against session 0009, whose order is SEEDED in
--     `mock-data/payment_orders.csv` WITH a gateway id
--     (`mock_order_60d71949376f499298d9`) and status `paid_held`. So the
--     webhook always had a row to bind to, and the code path that was
--     supposed to create that binding was never exercised. A row of fixture
--     data stood in for the write — the third time this exact shape of
--     blindness has hidden a money defect here, after the missing
--     `payer_user_id` (175) and the un-taken seat (181).
--
-- ⚠️  A SECURITY-DEFINER RPC, NOT AN UPDATE POLICY.
--
--     An `for update` policy on `payment_orders` would let a learner write
--     ANY column on their own order — amount, fee, status, mentor. That is
--     the last table in the schema that should accept arbitrary user writes.
--     So authority stays in the database and the surface stays one function
--     with one job: bind a gateway id to an unpaid order you are party to.
-- ═══════════════════════════════════════════════════════════════════════════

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
begin
  if coalesce(trim(p_gateway_order_id), '') = '' then
    raise exception 'VALIDATION_FAILED: a gateway order id is required';
  end if;

  -- Locked: two checkout attempts for the same order must not bind
  -- different gateway orders, and the loser must see the winner's value.
  select * into v_order from public.payment_orders where id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND: no such order';
  end if;

  /**
   * The payer and the learner are both parties to the transaction — 024
   * records that they can be different people, and either may be the one
   * driving checkout. A NULL uid is the service role (the webhook path and
   * scheduled work), which is trusted by definition here.
   */
  if v_uid is not null
     and v_order.learner_id <> v_uid
     and coalesce(v_order.payer_user_id, v_order.learner_id) <> v_uid
     and not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  /**
   * Idempotent for the SAME id, refused for a different one.
   *
   * A retried checkout legitimately re-binds the same gateway order, and
   * must not raise. Re-pointing a paid order at a DIFFERENT gateway order
   * would orphan the money already captured against the first, so that is a
   * conflict rather than an update.
   */
  if v_order.gateway_order_id is not null then
    if v_order.gateway_order_id = trim(p_gateway_order_id) then
      return json_build_object('order_id', v_order.id,
                               'gateway_order_id', v_order.gateway_order_id,
                               'bound', false);
    end if;
    raise exception 'CONFLICT: this order is already bound to a different gateway order';
  end if;

  -- Only an unpaid order may be bound. Anything from `paid_held` onwards has
  -- money against it and a binding change would detach that money.
  if v_order.status not in ('created', 'attempted', 'failed') then
    raise exception 'CONFLICT: only an unpaid order can be bound to a gateway order';
  end if;

  update public.payment_orders
     set gateway_order_id = trim(p_gateway_order_id),
         -- `attempted` is the honest state once a sheet can be opened: we
         -- have asked the aggregator for money and do not yet know.
         status = case when status = 'created' then 'attempted' else status end
   where id = p_order_id;

  return json_build_object('order_id', v_order.id,
                           'gateway_order_id', trim(p_gateway_order_id),
                           'bound', true);
end;
$$;

revoke all on function public.attach_gateway_order(uuid, text) from public, anon;
grant execute on function public.attach_gateway_order(uuid, text) to authenticated, service_role;

comment on function public.attach_gateway_order(uuid, text) is
  'Bind an aggregator order id to one of OUR unpaid orders. Exists because '
  'payment_orders has no UPDATE policy, so the previous direct update '
  'silently affected zero rows and no webhook could ever match an order the '
  'application created (182).';
